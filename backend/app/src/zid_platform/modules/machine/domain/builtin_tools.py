"""The tools the platform runs itself, and what each one's arguments must look like. Pure.

`evidence.lookup`  reads the audit trail of one object.            (evidence.read, risk 1, changes nothing)
`invoices.approve` marks one vendor bill APPROVED.                  (invoice.approve, risk 2, reversible in the business sense)
`purchases.create` records one purchase request against a mandate.  (purchase.create, risk 3, always needs a mandate)
`purchases.approve` approves one purchase request a person asked for.   (purchase.approve, inside the company's purchase limit)
`payments.prepare` prepares a payment batch from approved bills.   (payment.prepare, risk 3; a different person releases it)

`invoices.approve` always needs a mandate that holds the bill's amount, and approves only inside the company's payables policy; otherwise the
bill goes to people (CR-190).

Arguments are checked BEFORE a grant is spent, so a malformed call never burns one. None of these moves money: a purchase request is a record, not a payment.
"""

from __future__ import annotations

import re
from collections.abc import Mapping
from decimal import Decimal, InvalidOperation
from typing import Any

EVIDENCE_LOOKUP = "evidence.lookup"
INVOICES_APPROVE = "invoices.approve"
PURCHASES_CREATE = "purchases.create"
PURCHASES_APPROVE = "purchases.approve"
PAYMENTS_PREPARE = "payments.prepare"
BUILTIN_TOOLS = frozenset(
    {EVIDENCE_LOOKUP, INVOICES_APPROVE, PURCHASES_CREATE, PURCHASES_APPROVE, PAYMENTS_PREPARE}
)
NEEDS_MANDATE = frozenset(
    {INVOICES_APPROVE, PURCHASES_CREATE, PURCHASES_APPROVE}
)  # whatever the tool's registration says
ACTIONS = {
    EVIDENCE_LOOKUP: "evidence.read",
    INVOICES_APPROVE: "invoice.approve",
    PURCHASES_CREATE: "purchase.create",
    PURCHASES_APPROVE: "purchase.approve",
    PAYMENTS_PREPARE: "payment.prepare",
}
_UUID = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")
_CURRENCY = re.compile(r"^[A-Z]{3}$")
LOOKUP_LIMIT_MAX = 50
AMOUNT_MAX = Decimal(1000000000)


class ToolArgumentError(ValueError):
    def __init__(self, code: str, detail: str) -> None:
        super().__init__(f"{code}: {detail}")
        self.code = code
        self.detail = detail


def _text(args: Mapping[str, Any], key: str, limit: int) -> str:
    v = args.get(key)
    if not isinstance(v, str) or not " ".join(v.split()):
        raise ToolArgumentError("ARGUMENT_INVALID", f"{key} is required")
    out = " ".join(v.split())
    if len(out) > limit:
        raise ToolArgumentError("ARGUMENT_INVALID", f"{key} is longer than {limit}")
    return out


def money(args: Mapping[str, Any]) -> tuple[Decimal, str]:
    raw = args.get("amount")
    currency = args.get("currency")
    if not isinstance(raw, str) or not isinstance(currency, str) or not _CURRENCY.match(currency):
        raise ToolArgumentError(
            "ARGUMENT_INVALID", "amount is a decimal string and currency is three capital letters"
        )
    try:
        amount = Decimal(raw)
    except InvalidOperation as e:
        raise ToolArgumentError("ARGUMENT_INVALID", "amount is not a number") from e
    if (
        not amount.is_finite()
        or amount <= 0
        or amount > AMOUNT_MAX
        or amount != amount.quantize(Decimal("0.01"))
    ):
        raise ToolArgumentError(
            "ARGUMENT_INVALID",
            "amount must be above zero, below one billion, with at most two decimals",
        )
    return amount, currency


def check(tool_id: str, args: Mapping[str, Any]) -> dict[str, Any]:
    """The arguments as the tool will use them, or a ToolArgumentError. Unknown keys are refused: the grant is bound to exactly what is run."""
    if tool_id == EVIDENCE_LOOKUP:
        allowed = {"target_type", "target_ref", "limit"}
    elif tool_id == INVOICES_APPROVE:
        allowed = {"bill_id"}
    elif tool_id == PURCHASES_CREATE:
        allowed = {"vendor", "description", "amount", "currency"}
    elif tool_id == PURCHASES_APPROVE:
        allowed = {"request_id"}
    elif tool_id == PAYMENTS_PREPARE:
        allowed = {"currency", "supplier_id", "due_by", "pay_on"}
    else:
        raise ToolArgumentError("TOOL_NOT_BUILTIN", f"{tool_id} is not a tool the platform runs")
    extra = sorted(set(args) - allowed)
    if extra:
        raise ToolArgumentError("ARGUMENT_UNKNOWN", ", ".join(extra))
    if tool_id == EVIDENCE_LOOKUP:
        limit = args.get("limit", 20)
        if (
            isinstance(limit, bool)
            or not isinstance(limit, int)
            or not 1 <= limit <= LOOKUP_LIMIT_MAX
        ):
            raise ToolArgumentError(
                "ARGUMENT_INVALID", f"limit is a whole number from 1 to {LOOKUP_LIMIT_MAX}"
            )
        return {
            "target_type": _text(args, "target_type", 64),
            "target_ref": _text(args, "target_ref", 256),
            "limit": limit,
        }
    if tool_id == INVOICES_APPROVE:
        bill = _text(args, "bill_id", 36).lower()
        if not _UUID.match(bill):
            raise ToolArgumentError("ARGUMENT_INVALID", "bill_id is the bill's id")
        return {"bill_id": bill}
    if tool_id == PURCHASES_APPROVE:
        request = _text(args, "request_id", 36).lower()
        if not _UUID.match(request):
            raise ToolArgumentError("ARGUMENT_INVALID", "request_id is the purchase request's id")
        return {"request_id": request}
    if tool_id == PAYMENTS_PREPARE:
        out: dict[str, Any] = {}
        if args.get("currency") is not None:
            c = args["currency"]
            if not isinstance(c, str) or not _CURRENCY.match(c):
                raise ToolArgumentError("ARGUMENT_INVALID", "currency is three capital letters")
            out["currency"] = c
        if args.get("supplier_id") is not None:
            sid = _text(args, "supplier_id", 36).lower()
            if not _UUID.match(sid):
                raise ToolArgumentError("ARGUMENT_INVALID", "supplier_id is the supplier's id")
            out["supplier_id"] = sid
        for key in ("due_by", "pay_on"):
            if args.get(key) is not None:
                v = args[key]
                if not isinstance(v, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", v):
                    raise ToolArgumentError("ARGUMENT_INVALID", f"{key} is a date, e.g. 2026-12-31")
                out[key] = v
        return out
    amount, currency = money(args)
    return {
        "vendor": _text(args, "vendor", 160),
        "description": _text(args, "description", 500),
        "amount": amount,
        "currency": currency,
    }


def resource_for(tool_id: str, args: Mapping[str, Any]) -> tuple[str, str]:
    """The resource a call acts on, as a mandate names it (`invoice:<bill>`, `purchase:new`, `payment:batch`, `evidence:<kind>`)."""
    if tool_id == INVOICES_APPROVE:
        return "invoice", str(args["bill_id"])
    if tool_id == PURCHASES_CREATE:
        return "purchase", "new"
    if tool_id == PURCHASES_APPROVE:
        return "purchase", str(args["request_id"])
    if tool_id == PAYMENTS_PREPARE:
        return "payment", "batch"
    return "evidence", str(args.get("target_type", "record"))
