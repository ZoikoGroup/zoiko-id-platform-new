"""Accounts payable for agents (CR-190): what a bill may become, what the company's policy says, what must be checked before an agent approves,
and who may approve after it. Pure: no database, no clock (the caller passes `now`).

The platform decides who may approve what, for whom and up to how much, and proves it afterwards. It never moves money: a payment batch is a
file the company hands to its bank (see `payments`).
"""

from __future__ import annotations

import re
import unicodedata
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass, field, replace
from datetime import date, datetime, timedelta
from decimal import Decimal, InvalidOperation
from enum import StrEnum
from typing import Any


class PayablesError(ValueError):
    def __init__(self, code: str, detail: str = "") -> None:
        super().__init__(f"{code}: {detail}" if detail else code)
        self.code = code
        self.detail = detail


# ---------------------------------------------------------------- bills


class BillStatus(StrEnum):
    DRAFT = "DRAFT"  # read from an upload; a person confirms the details first
    PENDING = "PENDING"  # waiting for the checks and an agent or a person
    ON_HOLD = "ON_HOLD"  # stopped by a person, with a reason; released back to where it was
    AWAITING_APPROVAL = "AWAITING_APPROVAL"  # people decide (outside the agent's band, a finding, or the agent's mandate)
    APPROVED = "APPROVED"
    REJECTED = "REJECTED"  # final; the same supplier and reference may be added again, corrected
    VOIDED = "VOIDED"  # an approved bill that will never be paid (a credit note, a cancelled order); final
    SCHEDULED = "SCHEDULED"  # in a released payment batch
    PAID = "PAID"  # the company confirmed the bank paid it; final


B = BillStatus
_BILL_MOVES: dict[BillStatus, frozenset[BillStatus]] = {
    B.DRAFT: frozenset({B.PENDING, B.REJECTED}),
    B.PENDING: frozenset({B.AWAITING_APPROVAL, B.APPROVED, B.ON_HOLD, B.REJECTED}),
    B.AWAITING_APPROVAL: frozenset({B.APPROVED, B.ON_HOLD, B.REJECTED, B.PENDING}),
    B.ON_HOLD: frozenset({B.PENDING, B.AWAITING_APPROVAL, B.APPROVED, B.REJECTED}),
    B.APPROVED: frozenset({B.SCHEDULED, B.VOIDED, B.ON_HOLD, B.AWAITING_APPROVAL}),
    B.SCHEDULED: frozenset({B.PAID, B.APPROVED}),
    B.REJECTED: frozenset(),
    B.VOIDED: frozenset(),
    B.PAID: frozenset(),
}
OPEN_FOR_DECISION = frozenset({B.PENDING, B.AWAITING_APPROVAL})
COUNTS_AS_BILLED = frozenset(
    {B.DRAFT, B.PENDING, B.ON_HOLD, B.AWAITING_APPROVAL, B.APPROVED, B.SCHEDULED, B.PAID}
)


def check_bill_move(current: BillStatus | str, target: BillStatus | str) -> None:
    cur, tgt = BillStatus(current), BillStatus(target)
    if tgt not in _BILL_MOVES[cur]:
        raise PayablesError(
            "BILL_STATE_INVALID", f"a {cur.value.lower()} bill cannot become {tgt.value.lower()}"
        )


# ---------------------------------------------------------------- normalised keys

_SUFFIXES = frozenset(
    {
        "ltd", "limited", "llc", "llp", "inc", "incorporated", "corp", "corporation", "co", "company", "plc", "pvt", "private", "gmbh", "ag",
        "sa", "sas", "sarl", "bv", "nv", "pty", "pte", "srl", "spa", "oy", "ab", "as", "kk", "the",
    }
)  # fmt: skip


def name_key(name: str) -> str:
    """The same supplier written differently ('ACME Limited', 'Acme Ltd.', 'The Acme Co') has one key. Never empty for a non-empty name."""
    # any script: letters, their marks (Devanagari vowel signs) and digits are kept; everything else separates words
    folded = unicodedata.normalize("NFKC", name).casefold()
    words = "".join(ch if unicodedata.category(ch)[0] in "LMN" else " " for ch in folded).split()
    core = [w for w in words if w not in _SUFFIXES]
    return " ".join(core or words)


def reference_key(reference: str) -> str:
    """'INV-1001', 'inv 1001' and 'INV/1001' are one reference. A reference of symbols only keeps its trimmed text."""
    key = re.sub(r"[^A-Za-z0-9]+", "", reference).upper()
    return key or " ".join(reference.split()).upper()


def clean_text(value: Any, field_name: str, limit: int, *, required: bool = True) -> str | None:
    if value is None or (isinstance(value, str) and not value.strip()):
        if required:
            raise PayablesError("ARGUMENT_INVALID", f"{field_name} is required")
        return None
    if not isinstance(value, str):
        raise PayablesError("ARGUMENT_INVALID", f"{field_name} is text")
    out = " ".join(value.split())
    if len(out) > limit:
        raise PayablesError("ARGUMENT_INVALID", f"{field_name} is longer than {limit}")
    return out


_CURRENCY = re.compile(r"^[A-Z]{3}$")
AMOUNT_MAX = Decimal(1_000_000_000)


def amount_of(value: Any, field_name: str = "amount", *, allow_zero: bool = False) -> Decimal:
    """A decimal string with at most two decimals, above zero (or zero when allowed), below one billion."""
    if isinstance(value, bool) or not isinstance(value, (str, int, Decimal)):
        raise PayablesError("ARGUMENT_INVALID", f"{field_name} is a decimal string")
    try:
        amount = Decimal(str(value))
    except InvalidOperation as e:
        raise PayablesError("ARGUMENT_INVALID", f"{field_name} is not a number") from e
    low_ok = amount >= 0 if allow_zero else amount > 0
    if (
        not amount.is_finite()
        or not low_ok
        or amount >= AMOUNT_MAX
        or amount != amount.quantize(Decimal("0.01"))
    ):
        raise PayablesError(
            "ARGUMENT_INVALID",
            f"{field_name} must be {'zero or more' if allow_zero else 'above zero'}, below one billion, with at most two decimals",
        )
    return amount


def currency_of(value: Any) -> str:
    if not isinstance(value, str) or not _CURRENCY.match(value):
        raise PayablesError("ARGUMENT_INVALID", "currency is three capital letters, e.g. USD")
    return value


def date_of(value: Any, field_name: str) -> date | None:
    if value in (None, ""):
        return None
    if isinstance(value, date):
        return value
    try:
        return date.fromisoformat(str(value))
    except ValueError as e:
        raise PayablesError("ARGUMENT_INVALID", f"{field_name} is a date, e.g. 2026-12-08") from e


@dataclass(frozen=True, slots=True)
class BillInput:
    """What a person (or a confirmed upload) says the bill is."""

    vendor: str
    reference: str
    amount: Decimal
    currency: str
    supplier_id: str | None = None
    description: str | None = None
    issue_date: date | None = None
    due_date: date | None = None
    subtotal: Decimal | None = None
    tax_amount: Decimal | None = None
    cost_centre: str | None = None
    po_id: str | None = None


_UUID = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")


def uuid_of(value: Any, field_name: str, *, required: bool = False) -> str | None:
    if value in (None, ""):
        if required:
            raise PayablesError("ARGUMENT_INVALID", f"{field_name} is required")
        return None
    v = str(value).lower()
    if not _UUID.match(v):
        raise PayablesError("ARGUMENT_INVALID", f"{field_name} is an id")
    return v


def bill_input(raw: Mapping[str, Any]) -> BillInput:
    """Checked and normalised; the totals must add up when both parts are given."""
    amount = amount_of(raw.get("amount"))
    subtotal = (
        amount_of(raw["subtotal"], "subtotal", allow_zero=True)
        if raw.get("subtotal") not in (None, "")
        else None
    )
    tax = (
        amount_of(raw["tax_amount"], "tax_amount", allow_zero=True)
        if raw.get("tax_amount") not in (None, "")
        else None
    )
    if subtotal is not None and tax is not None and subtotal + tax != amount:
        raise PayablesError(
            "BILL_TOTALS_MISMATCH", f"subtotal {subtotal} plus tax {tax} is not the total {amount}"
        )
    issued, due = (
        date_of(raw.get("issue_date"), "issue_date"),
        date_of(raw.get("due_date"), "due_date"),
    )
    if issued and due and due < issued:
        raise PayablesError("ARGUMENT_INVALID", "the due date is before the issue date")
    return BillInput(
        vendor=clean_text(raw.get("vendor"), "vendor", 160) or "",
        reference=clean_text(raw.get("reference"), "reference", 80) or "",
        amount=amount,
        currency=currency_of(raw.get("currency")),
        supplier_id=uuid_of(raw.get("supplier_id"), "supplier_id"),
        description=clean_text(raw.get("description"), "description", 500, required=False),
        issue_date=issued,
        due_date=due,
        subtotal=subtotal,
        tax_amount=tax,
        cost_centre=clean_text(raw.get("cost_centre"), "cost_centre", 80, required=False),
        po_id=uuid_of(raw.get("po_id"), "po_id"),
    )


# ---------------------------------------------------------------- the company's policy


@dataclass(frozen=True, slots=True)
class PayablesPolicy:
    """D-1..D-5 of docs/specs/payables-agent-design.md. A company without its own policy gets these defaults, marked as such."""

    currency: str = "USD"
    agent_limit: Decimal = Decimal(
        "1000.00"
    )  # an agent may approve alone up to this, inside its mandate (D-1)
    two_person_limit: Decimal = Decimal("10000.00")  # above this two different people approve (D-2)
    duplicate_window_days: int = 30  # D-4
    match_tolerance_pct: Decimal = Decimal("2.00")  # D-5
    bank_hold_hours: int = 72  # D-3
    auto_run_agent_id: str | None = None
    auto_run_mandate_id: str | None = None
    auto_run_represented_id: str | None = None
    auto_run_enabled_by: str | None = None
    auto_run_on_ready: bool = (
        False  # CR-191: the bill agent looks at a bill as soon as a person makes it ready
    )
    add_read_bills: bool = (
        False  # CR-191: a clearly read upload becomes a bill without a second step
    )
    # the purchase agent (CR-208): approves a purchase a person asked for, up to `purchase_limit`; anything else waits for another person
    purchase_agent_id: str | None = None
    purchase_mandate_id: str | None = None
    purchase_represented_id: str | None = None
    purchase_enabled_by: str | None = None
    purchase_limit: Decimal = Decimal("0.00")
    # the audit agent: after an approval it reads the item's trail and checks it (CR-208)
    audit_agent_id: str | None = None
    audit_enabled_by: str | None = None
    version: int = 0  # 0 = the defaults, never saved
    updated_by: str | None = None
    updated_at: datetime | None = None

    @property
    def is_default(self) -> bool:
        return self.version == 0


def policy_from(raw: Mapping[str, Any], current: PayablesPolicy) -> PayablesPolicy:
    """A change a person asked for, checked. Fields left out keep their current value."""
    out = current
    if "currency" in raw:
        out = replace(out, currency=currency_of(raw["currency"]))
    for key in ("agent_limit", "two_person_limit"):
        if key in raw:
            amount = amount_of(raw[key], key, allow_zero=True)
            out = (
                replace(out, agent_limit=amount)
                if key == "agent_limit"
                else replace(out, two_person_limit=amount)
            )
    if out.two_person_limit < out.agent_limit:
        raise PayablesError(
            "POLICY_INVALID", "the two-person limit cannot be below the agent limit"
        )
    for key, low, high in (("duplicate_window_days", 0, 365), ("bank_hold_hours", 0, 720)):
        if key in raw:
            v = raw[key]
            if isinstance(v, bool) or not isinstance(v, int) or not low <= v <= high:
                raise PayablesError(
                    "POLICY_INVALID", f"{key} is a whole number from {low} to {high}"
                )
            out = (
                replace(out, duplicate_window_days=v)
                if key == "duplicate_window_days"
                else replace(out, bank_hold_hours=v)
            )
    if "match_tolerance_pct" in raw:
        try:
            tol = Decimal(str(raw["match_tolerance_pct"]))
        except InvalidOperation as e:
            raise PayablesError("POLICY_INVALID", "match_tolerance_pct is a number") from e
        if (
            not tol.is_finite()
            or not Decimal(0) <= tol <= Decimal(50)
            or tol != tol.quantize(Decimal("0.01"))
        ):
            raise PayablesError(
                "POLICY_INVALID", "match_tolerance_pct is from 0 to 50, at most two decimals"
            )
        out = replace(out, match_tolerance_pct=tol)
    if "auto_run" in raw:
        auto = raw["auto_run"]
        if auto is None:
            out = replace(
                out,
                auto_run_agent_id=None,
                auto_run_mandate_id=None,
                auto_run_represented_id=None,
                auto_run_enabled_by=None,
            )
        elif isinstance(auto, Mapping):
            out = replace(
                out,
                auto_run_agent_id=uuid_of(auto.get("agent_id"), "auto_run.agent_id", required=True),
                auto_run_mandate_id=uuid_of(
                    auto.get("mandate_id"), "auto_run.mandate_id", required=True
                ),
                auto_run_represented_id=uuid_of(
                    auto.get("represented_principal_id"),
                    "auto_run.represented_principal_id",
                    required=True,
                ),
            )
        else:
            raise PayablesError("POLICY_INVALID", "auto_run is an object or null")
    if "purchase_run" in raw:
        run = raw["purchase_run"]
        if run is None:
            out = replace(
                out,
                purchase_agent_id=None,
                purchase_mandate_id=None,
                purchase_represented_id=None,
                purchase_enabled_by=None,
                purchase_limit=Decimal("0.00"),
            )
        elif isinstance(run, Mapping):
            out = replace(
                out,
                purchase_agent_id=uuid_of(
                    run.get("agent_id"), "purchase_run.agent_id", required=True
                ),
                purchase_mandate_id=uuid_of(
                    run.get("mandate_id"), "purchase_run.mandate_id", required=True
                ),
                purchase_represented_id=uuid_of(
                    run.get("represented_principal_id"),
                    "purchase_run.represented_principal_id",
                    required=True,
                ),
                purchase_limit=amount_of(run.get("limit"), "purchase_run.limit"),
            )
        else:
            raise PayablesError("POLICY_INVALID", "purchase_run is an object or null")
    if "audit_run" in raw:
        run = raw["audit_run"]
        if run is None:
            out = replace(out, audit_agent_id=None, audit_enabled_by=None)
        elif isinstance(run, Mapping):
            out = replace(
                out,
                audit_agent_id=uuid_of(run.get("agent_id"), "audit_run.agent_id", required=True),
            )
        else:
            raise PayablesError("POLICY_INVALID", "audit_run is an object or null")
    for key in ("auto_run_on_ready", "add_read_bills"):
        if key in raw:
            if not isinstance(raw[key], bool):
                raise PayablesError("POLICY_INVALID", f"{key} is true or false")
            out = replace(out, **{key: raw[key]})
    if out.auto_run_on_ready and not out.auto_run_agent_id:
        out = replace(out, auto_run_on_ready=False)  # nothing to run without a bill agent
    return out


# ---------------------------------------------------------------- checks before approval


class Severity(StrEnum):
    INFO = "INFO"  # shown, changes nothing
    PEOPLE = "PEOPLE"  # the agent may not approve; people decide
    BLOCK = "BLOCK"  # nobody approves until it is fixed (a blocked supplier)


@dataclass(frozen=True, slots=True)
class Finding:
    code: str
    severity: Severity
    text: str

    def as_json(self) -> dict[str, str]:
        return {"code": self.code, "severity": self.severity.value, "text": self.text}


@dataclass(frozen=True, slots=True)
class SupplierFacts:
    supplier_id: str
    status: str  # ACTIVE | BLOCKED
    verified: bool
    bank_hold_until: datetime | None = None
    bank_shared_with: int = 0  # other active suppliers paid to the same account


@dataclass(frozen=True, slots=True)
class OrderFacts:
    po_id: str
    status: str
    supplier_id: str | None
    currency: str
    amount: Decimal
    received_amount: Decimal
    billed_other: Decimal  # other live bills against this order


@dataclass(frozen=True, slots=True)
class BillFacts:
    amount: Decimal
    currency: str
    supplier: SupplierFacts | None = None
    order: OrderFacts | None = None
    duplicates: int = (
        0  # other live bills from the same supplier for the same amount inside the window
    )
    duplicate_of: tuple[
        str, ...
    ] = ()  # their bill numbers, oldest first, so a person can tell which bill this may repeat
    subtotal: Decimal | None = None
    tax_amount: Decimal | None = None
    due_date: date | None = None


def _duplicate_text(f: BillFacts, days: int) -> str:
    """Name the earlier bill(s), so a person can tell which bill this one may repeat and decide which to keep."""
    window = f"in the last {days} days"
    if not f.duplicate_of:
        return f"{f.duplicates} other bill(s) from this supplier for the same amount {window}."
    shown = ", ".join(f.duplicate_of[:3])
    more = f" and {len(f.duplicate_of) - 3} more" if len(f.duplicate_of) > 3 else ""
    word = "bill" if len(f.duplicate_of) == 1 else "bills"
    return f"Possible duplicate of {word} {shown}{more}: same supplier and amount {window}."


def findings(f: BillFacts, policy: PayablesPolicy, now: datetime) -> list[Finding]:
    out: list[Finding] = []
    s = f.supplier
    if s is None:
        out.append(
            Finding(
                "SUPPLIER_NOT_LINKED",
                Severity.PEOPLE,
                "The bill does not name a supplier from the supplier register.",
            )
        )
    else:
        if s.status == "BLOCKED":
            out.append(
                Finding(
                    "SUPPLIER_BLOCKED",
                    Severity.BLOCK,
                    "The supplier is blocked. Unblock it or reject the bill.",
                )
            )
        if not s.verified:
            out.append(
                Finding(
                    "SUPPLIER_NOT_VERIFIED", Severity.PEOPLE, "The supplier has not been verified."
                )
            )
        if s.bank_hold_until is not None and s.bank_hold_until > now:
            out.append(
                Finding(
                    "SUPPLIER_BANK_HOLD",
                    Severity.PEOPLE,
                    f"The supplier's bank details changed recently (hold until {s.bank_hold_until:%Y-%m-%d %H:%M} UTC).",
                )
            )
        if s.bank_shared_with:
            out.append(
                Finding(
                    "SUPPLIER_BANK_SHARED",
                    Severity.PEOPLE,
                    f"The supplier's bank account is also used by {s.bank_shared_with} other supplier(s).",
                )
            )
    if f.duplicates:
        out.append(
            Finding(
                "POSSIBLE_DUPLICATE",
                Severity.PEOPLE,
                _duplicate_text(f, policy.duplicate_window_days),
            )
        )
    if (
        f.subtotal is not None
        and f.tax_amount is not None
        and f.subtotal + f.tax_amount != f.amount
    ):
        out.append(
            Finding("TOTALS_MISMATCH", Severity.PEOPLE, "Subtotal plus tax is not the total.")
        )
    o = f.order
    if o is not None:
        out.extend(
            order_findings(
                o, f.amount, f.currency, s.supplier_id if s else None, policy.match_tolerance_pct
            )
        )
    if f.currency != policy.currency:
        out.append(
            Finding(
                "CURRENCY_NOT_POLICY",
                Severity.PEOPLE,
                f"The bill is in {f.currency}; the company's approval bands are in {policy.currency}.",
            )
        )
    elif f.amount > policy.agent_limit:
        out.append(
            Finding(
                "OVER_AGENT_LIMIT",
                Severity.PEOPLE,
                f"{f.amount} {f.currency} is above what an agent may approve alone ({policy.agent_limit}).",
            )
        )
    if f.due_date is not None and f.due_date < now.date():
        out.append(
            Finding("PAST_DUE", Severity.INFO, f"The bill was due on {f.due_date.isoformat()}.")
        )
    return out


OPEN_ORDER = frozenset({"APPROVED", "ORDERED", "PARTLY_RECEIVED", "RECEIVED"})


def order_findings(
    o: OrderFacts, amount: Decimal, currency: str, supplier_id: str | None, tolerance_pct: Decimal
) -> list[Finding]:
    """Three-way match: the bill, the order and what was received. The bill plus what was billed before may not pass what was received by more than
    the tolerance; with nothing received yet, people decide."""
    out: list[Finding] = []
    if o.status not in OPEN_ORDER:
        out.append(
            Finding(
                "ORDER_NOT_OPEN",
                Severity.PEOPLE,
                f"The purchase order is {o.status.lower().replace('_', ' ')}.",
            )
        )
    if supplier_id is not None and o.supplier_id is not None and o.supplier_id != supplier_id:
        out.append(
            Finding(
                "ORDER_OTHER_SUPPLIER",
                Severity.PEOPLE,
                "The purchase order is for another supplier.",
            )
        )
    if o.currency != currency:
        out.append(
            Finding(
                "ORDER_OTHER_CURRENCY", Severity.PEOPLE, f"The purchase order is in {o.currency}."
            )
        )
        return out
    allowed = (o.received_amount * (Decimal(100) + tolerance_pct) / Decimal(100)).quantize(
        Decimal("0.01")
    )
    if o.received_amount <= 0:
        out.append(
            Finding(
                "ORDER_NOTHING_RECEIVED",
                Severity.PEOPLE,
                "Nothing has been received against the purchase order yet.",
            )
        )
    elif o.billed_other + amount > allowed:
        out.append(
            Finding(
                "ORDER_OVER_RECEIVED",
                Severity.PEOPLE,
                f"Billed {o.billed_other + amount} {currency} against {o.received_amount} received (tolerance {tolerance_pct}%).",
            )
        )
    return out


@dataclass(frozen=True, slots=True)
class Route:
    agent_may_approve: bool
    approvals_needed: int  # people, when people decide
    blocked: bool  # nobody may approve now
    findings: tuple[Finding, ...] = field(default_factory=tuple)

    @property
    def reasons(self) -> list[str]:
        return [x.code for x in self.findings if x.severity is not Severity.INFO]


def route(
    f: BillFacts, policy: PayablesPolicy, now: datetime, extra: Iterable[Finding] = ()
) -> Route:
    """Who decides. `extra` carries what only the caller knows, such as the agent's mandate refusing the amount."""
    found = [*findings(f, policy, now), *extra]
    blocked = any(x.severity is Severity.BLOCK for x in found)
    people = any(x.severity is not Severity.INFO for x in found)
    two = f.currency != policy.currency or f.amount > policy.two_person_limit
    return Route(
        agent_may_approve=not people,
        approvals_needed=2 if two else 1,
        blocked=blocked,
        findings=tuple(found),
    )


def mandate_finding(code: str) -> Finding:
    text = {
        "MANDATE_VALUE_LIMIT": "The agent's mandate cannot hold this amount (its per-bill or total limit).",
        "MANDATE_CURRENCY_MISMATCH": "The agent's mandate is in another currency.",
        "MANDATE_COUNT_LIMIT": "The agent's mandate has used all its approvals.",
        "MANDATE_NOT_ACTIVE": "The agent's mandate is not active.",
        "MANDATE_NOT_HELD": "No amount was held on the agent's mandate for this bill.",
    }.get(code, f"The agent's mandate refused the amount ({code}).")
    return Finding(
        code if code.startswith("MANDATE_") else f"MANDATE_{code}", Severity.PEOPLE, text
    )


# ---------------------------------------------------------------- people's approvals


def person_approval_problem(
    *,
    person_id: str,
    added_by: str,
    approved_this_round: Sequence[str],
    route_now: Route,
    status: BillStatus | str,
) -> str | None:
    """Why this person may not approve now, or None."""
    if BillStatus(status) not in OPEN_FOR_DECISION:
        return "BILL_NOT_OPEN"
    if route_now.blocked:
        return "BILL_BLOCKED"
    if person_id == added_by:
        return "APPROVER_ADDED_BILL"  # whoever added a bill does not approve it
    if person_id in approved_this_round:
        return "APPROVER_ALREADY_APPROVED"  # two approvals are two different people
    return None


# ---------------------------------------------------------------- purchase orders


class OrderStatus(StrEnum):
    REQUESTED = "REQUESTED"
    APPROVED = "APPROVED"
    REJECTED = "REJECTED"
    ORDERED = "ORDERED"
    PARTLY_RECEIVED = "PARTLY_RECEIVED"
    RECEIVED = "RECEIVED"
    CLOSED = "CLOSED"
    CANCELLED = "CANCELLED"


O = OrderStatus
_ORDER_MOVES: dict[OrderStatus, frozenset[OrderStatus]] = {
    O.REQUESTED: frozenset({O.APPROVED, O.REJECTED, O.CANCELLED}),
    O.APPROVED: frozenset({O.ORDERED, O.CANCELLED}),
    O.ORDERED: frozenset({O.PARTLY_RECEIVED, O.RECEIVED, O.CANCELLED}),
    O.PARTLY_RECEIVED: frozenset({O.PARTLY_RECEIVED, O.RECEIVED, O.CLOSED}),
    O.RECEIVED: frozenset({O.CLOSED}),
    O.REJECTED: frozenset(),
    O.CLOSED: frozenset(),
    O.CANCELLED: frozenset(),
}


def check_order_move(current: OrderStatus | str, target: OrderStatus | str) -> None:
    cur, tgt = OrderStatus(current), OrderStatus(target)
    if tgt not in _ORDER_MOVES[cur]:
        raise PayablesError(
            "ORDER_STATE_INVALID",
            f"a {cur.value.lower().replace('_', ' ')} order cannot become {tgt.value.lower().replace('_', ' ')}",
        )


def receive(
    amount: Decimal, received_before: Decimal, more: Decimal, tolerance_pct: Decimal
) -> tuple[Decimal, OrderStatus]:
    """Goods or services received: the running total and the order's new status. More than ordered plus the tolerance is refused."""
    total = received_before + more
    ceiling = (amount * (Decimal(100) + tolerance_pct) / Decimal(100)).quantize(Decimal("0.01"))
    if total > ceiling:
        raise PayablesError(
            "ORDER_OVER_RECEIVED",
            f"received {total} is more than ordered {amount} (tolerance {tolerance_pct}%)",
        )
    return total, (O.RECEIVED if total >= amount else O.PARTLY_RECEIVED)


# ---------------------------------------------------------------- bank details


def iban_ok(iban: str) -> bool:
    s = re.sub(r"\s+", "", iban).upper()
    if not re.fullmatch(r"[A-Z]{2}[0-9]{2}[A-Z0-9]{11,30}", s):
        return False
    digits = "".join(str(int(ch, 36)) for ch in s[4:] + s[:4])
    return int(digits) % 97 == 1


_BANK_CODE = {
    "IN": (re.compile(r"^[A-Z]{4}0[A-Z0-9]{6}$"), "IFSC"),
    "GB": (re.compile(r"^[0-9]{6}$"), "sort code"),
    "US": (re.compile(r"^[0-9]{9}$"), "ABA routing number"),
    "CA": (re.compile(r"^[0-9]{8,9}$"), "transit and institution number"),
    "AU": (re.compile(r"^[0-9]{6}$"), "BSB"),
}


@dataclass(frozen=True, slots=True)
class BankDetails:
    account_name: str
    country: str
    iban: str | None = None
    account_number: str | None = None
    bank_code: str | None = None  # IFSC, sort code, routing number, BSB
    bic: str | None = None

    @property
    def account(self) -> str:
        return self.iban or self.account_number or ""

    def masked(self) -> str:
        acct = self.account
        return f"•••• {acct[-4:]}" if len(acct) >= 4 else "••••"

    def fingerprint_source(self) -> str:
        """What makes two sets of details the same account (never stored in clear)."""
        return (
            f"{self.country}|{self.iban or ''}|{self.bank_code or ''}|{self.account_number or ''}"
        )

    def as_json(self) -> dict[str, str | None]:
        return {
            "account_name": self.account_name, "country": self.country, "iban": self.iban, "account_number": self.account_number,
            "bank_code": self.bank_code, "bic": self.bic,
        }  # fmt: skip


def bank_details(raw: Mapping[str, Any]) -> BankDetails:
    name = clean_text(raw.get("account_name"), "account_name", 140) or ""
    country = raw.get("country")
    if not isinstance(country, str) or not re.fullmatch(r"[A-Z]{2}", country):
        raise PayablesError("BANK_INVALID", "country is two capital letters, e.g. IN")
    iban = re.sub(r"\s+", "", str(raw.get("iban") or "")).upper() or None
    number = re.sub(r"[\s-]+", "", str(raw.get("account_number") or "")) or None
    code = re.sub(r"[\s-]+", "", str(raw.get("bank_code") or "")).upper() or None
    bic = re.sub(r"\s+", "", str(raw.get("bic") or "")).upper() or None
    if iban:
        if not iban_ok(iban):
            raise PayablesError("BANK_INVALID", "the IBAN is not valid (check digits)")
        if number:
            raise PayablesError("BANK_INVALID", "give an IBAN or an account number, not both")
    else:
        if not number or not re.fullmatch(r"[0-9A-Za-z]{4,34}", number):
            raise PayablesError("BANK_INVALID", "an account number is 4 to 34 letters or digits")
        rule = _BANK_CODE.get(country)
        if rule and (not code or not rule[0].match(code)):
            raise PayablesError(
                "BANK_INVALID", f"a {rule[1]} is required for an account in {country}"
            )
    if bic and not re.fullmatch(r"[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?", bic):
        raise PayablesError("BANK_INVALID", "the BIC/SWIFT code is 8 or 11 letters and digits")
    return BankDetails(
        account_name=name,
        country=country,
        iban=iban,
        account_number=number,
        bank_code=code,
        bic=bic,
    )


def bank_change_problem(*, person_id: str, requested_by: str, status: str) -> str | None:
    """A bank change is confirmed by a second person, never by whoever asked for it."""
    if status != "REQUESTED":
        return "BANK_CHANGE_NOT_OPEN"
    if person_id == requested_by:
        return "BANK_CHANGE_SAME_PERSON"
    return None


def bank_hold_until(confirmed_at: datetime, hours: int) -> datetime | None:
    return confirmed_at + timedelta(hours=hours) if hours else None


# ---------------------------------------------------------------- payment batches


class BatchStatus(StrEnum):
    DRAFT = "DRAFT"  # prepared by an agent or a person; nothing is scheduled yet
    RELEASED = "RELEASED"  # a different person released it; its bills are SCHEDULED
    EXPORTED = "EXPORTED"  # the bank file was taken
    PAID = "PAID"  # the company confirmed the bank paid it
    CANCELLED = "CANCELLED"


P = BatchStatus
_BATCH_MOVES: dict[BatchStatus, frozenset[BatchStatus]] = {
    P.DRAFT: frozenset({P.RELEASED, P.CANCELLED}),
    P.RELEASED: frozenset({P.EXPORTED, P.CANCELLED}),
    P.EXPORTED: frozenset({P.PAID, P.CANCELLED}),
    P.PAID: frozenset(),
    P.CANCELLED: frozenset(),
}


def check_batch_move(current: BatchStatus | str, target: BatchStatus | str) -> None:
    cur, tgt = BatchStatus(current), BatchStatus(target)
    if tgt not in _BATCH_MOVES[cur]:
        raise PayablesError(
            "BATCH_STATE_INVALID", f"a {cur.value.lower()} batch cannot become {tgt.value.lower()}"
        )


@dataclass(frozen=True, slots=True)
class BatchLine:
    bill_id: str
    status: str
    currency: str
    amount: Decimal
    supplier_id: str | None
    supplier_status: str | None
    bank_fingerprint: str | None  # the supplier's account now
    bank_fingerprint_at_prepare: str | None  # the account when the batch was prepared
    bank_hold_until: datetime | None
    approvers: frozenset[str]


def batch_problems(lines: Sequence[BatchLine], now: datetime, *, at_release: bool) -> list[str]:
    """What stops a batch from being prepared or released. Every bill approved, one currency, a supplier with bank details not in a change hold
    and, at release, the same account as when it was prepared (a change in between is the classic payment fraud)."""
    out: list[str] = []
    if not lines:
        return ["BATCH_EMPTY"]
    if len({x.currency for x in lines}) > 1:
        out.append("BATCH_MIXED_CURRENCY")
    for x in lines:
        tag = x.bill_id[:8]
        if (
            x.status != B.APPROVED.value
        ):  # bills stay APPROVED in a draft batch and become SCHEDULED when it is released
            out.append(f"BILL_NOT_APPROVED:{tag}")
        if x.supplier_id is None:
            out.append(f"BILL_NO_SUPPLIER:{tag}")
            continue
        if x.supplier_status == "BLOCKED":
            out.append(f"SUPPLIER_BLOCKED:{tag}")
        if not x.bank_fingerprint:
            out.append(f"SUPPLIER_NO_BANK:{tag}")
        if x.bank_hold_until is not None and x.bank_hold_until > now:
            out.append(f"SUPPLIER_BANK_HOLD:{tag}")
        if at_release and x.bank_fingerprint != x.bank_fingerprint_at_prepare:
            out.append(f"SUPPLIER_BANK_CHANGED:{tag}")
    return out


def release_problem(*, person_id: str, prepared_by: str, lines: Sequence[BatchLine]) -> str | None:
    """The person who releases a batch did not prepare it and approved none of its bills."""
    if person_id == prepared_by:
        return "RELEASER_PREPARED_BATCH"
    if any(person_id in x.approvers for x in lines):
        return "RELEASER_APPROVED_BILL"
    return None


def money_sum(values: Iterable[Decimal]) -> Decimal:
    return sum(values, Decimal("0.00")).quantize(Decimal("0.01"))


# ---------------------------------------------------------------- the daily summary (CR-191)


def summary_totals(rows: Sequence[tuple[str, str, int, Decimal]]) -> dict[str, Any]:
    """(event, currency, count, total) rows of the agent's bill events in a period -> the counts and per-currency totals the summary email shows.
    Amounts in different currencies are never added together; currencies are listed in alphabetical order."""
    approved: dict[str, tuple[int, Decimal]] = {}
    sent: dict[str, tuple[int, Decimal]] = {}
    for event, currency, n, total in rows:
        bucket = approved if event == "APPROVED" else sent if event == "SENT_TO_PEOPLE" else None
        if bucket is None:
            continue
        c, t = bucket.get(currency, (0, Decimal(0)))
        bucket[currency] = (c + n, t + Decimal(str(total)))

    def words(b: dict[str, tuple[int, Decimal]]) -> str:
        return ", ".join(f"{cur} {b[cur][1]:.2f}" for cur in sorted(b)) or "nothing"

    return {
        "approved": sum(c for c, _ in approved.values()),
        "approved_totals": words(approved),
        "sent_to_people": sum(c for c, _ in sent.values()),
        "sent_totals": words(sent),
    }


def purchase_agent_reasons(
    *,
    amount: Decimal,
    currency: str,
    supplier_status: str | None,
    repeated: bool,
    held: bool,
    policy: PayablesPolicy,
) -> list[str]:
    """Why the purchase agent leaves a request for another person; empty when it may approve it. `supplier_status` None: not in the list."""
    out: list[str] = []
    if supplier_status is None:
        out.append("The supplier is not in your supplier list.")
    elif supplier_status == "BLOCKED":
        out.append("The supplier is blocked.")
    if currency != policy.currency:
        out.append(f"It is in {currency}; the agent approves only in {policy.currency}.")
    elif amount > policy.purchase_limit:
        out.append(
            f"{amount} {currency} is above the agent's limit of {policy.purchase_limit} {currency}."
        )
    if repeated:
        out.append("The same amount was asked from this supplier recently.")
    if not held:
        out.append("The agent's mandate does not cover this amount.")
    return out


def audit_reasons(
    *,
    records: int,
    asked_by: str,
    approvers: Sequence[str],
    agent_approval: Mapping[str, Any] | None,
    amount: Decimal,
    billed: Decimal | None = None,
    received: Decimal | None = None,
) -> list[str]:
    """What the audit agent finds wrong with an approved bill or purchase; empty when it passes. `agent_approval` is the data of the approval an
    agent made (None when people approved): its limit at the time and its signed action. `billed`/`received` only for purchases."""
    out: list[str] = []
    if records == 0:
        out.append("There is no audit record for it.")
    if agent_approval is not None:
        limit = agent_approval.get("agent_limit")
        if limit is None or amount > Decimal(str(limit)):
            out.append("The agent's approval was not inside its limit.")
        if not agent_approval.get("action_id"):
            out.append("The agent's approval has no signed receipt.")
    elif not approvers:
        out.append("No approval is recorded.")
    elif asked_by in approvers:
        out.append("The person who added or asked for it approved it.")
    if billed is not None and received is not None and billed > received:
        out.append(f"The bills ({billed}) are more than what was received ({received}).")
    return out
