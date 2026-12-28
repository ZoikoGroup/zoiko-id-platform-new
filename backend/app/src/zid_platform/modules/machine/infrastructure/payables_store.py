"""Payables storage (CR-190, machine_0019..0022): the company policy, bills and their history, people's approvals, suppliers, bank changes,
uploaded documents, purchase orders and payment batches. Tenant-scoped by row-level security; the caller's transaction sets the tenant.

Every update of a bill, supplier, order or batch names the version it read, so two people acting at once cannot both win.
"""

from __future__ import annotations

import json
import uuid
from collections.abc import Mapping, Sequence
from datetime import date, datetime
from decimal import Decimal
from typing import Any

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncConnection

from zid_platform.modules.machine.domain.payables import (
    BillInput,
    PayablesPolicy,
    name_key,
    reference_key,
)


def _u(v: str | None) -> uuid.UUID | None:
    return uuid.UUID(v) if v else None


def _s(v: Any) -> str | None:
    return str(v) if v is not None else None


def _iso(v: datetime | date | None) -> str | None:
    return v.isoformat() if v is not None else None


def _money(v: Decimal | None) -> str | None:
    return str(v) if v is not None else None


# ---------------------------------------------------------------- policy


async def load_policy(conn: AsyncConnection) -> tuple[PayablesPolicy, dict[str, Any]]:
    """(policy, payer {sealed, masked, name}); the defaults (version 0) when the company never saved one."""
    r = (await conn.execute(text("SELECT * FROM agent.payables_policy"))).first()
    if r is None:
        return PayablesPolicy(), {"sealed": None, "masked": None, "name": None}
    m = r._mapping
    return (
        PayablesPolicy(
            currency=m["currency"], agent_limit=m["agent_limit"], two_person_limit=m["two_person_limit"], duplicate_window_days=m["duplicate_window_days"],
            match_tolerance_pct=m["match_tolerance_pct"], bank_hold_hours=m["bank_hold_hours"], auto_run_agent_id=_s(m["auto_run_agent_id"]),
            auto_run_mandate_id=_s(m["auto_run_mandate_id"]), auto_run_represented_id=_s(m["auto_run_represented_id"]),
            auto_run_enabled_by=_s(m["auto_run_enabled_by"]), auto_run_on_ready=m["auto_run_on_ready"], add_read_bills=m["add_read_bills"],
            audit_agent_id=_s(m["audit_agent_id"]), audit_enabled_by=_s(m["audit_enabled_by"]),
            purchase_agent_id=_s(m["purchase_agent_id"]), purchase_mandate_id=_s(m["purchase_mandate_id"]),
            purchase_represented_id=_s(m["purchase_represented_id"]), purchase_enabled_by=_s(m["purchase_enabled_by"]), purchase_limit=m["purchase_limit"],
            version=m["version"], updated_by=_s(m["updated_by"]), updated_at=m["updated_at"],
        ),
        {"sealed": m["payer_sealed"], "masked": m["payer_masked"], "name": m["payer_name"]},
    )  # fmt: skip


async def save_policy(
    conn: AsyncConnection,
    tenant_id: str,
    p: PayablesPolicy,
    *,
    by: str,
    expected_version: int,
    now: datetime,
) -> bool:
    """Insert the first policy (expected_version 0) or update the one read. False when someone changed it in between."""
    params = {
        "t": uuid.UUID(tenant_id), "c": p.currency, "al": p.agent_limit, "tl": p.two_person_limit, "dw": p.duplicate_window_days,
        "mt": p.match_tolerance_pct, "bh": p.bank_hold_hours, "ra": _u(p.auto_run_agent_id), "rm": _u(p.auto_run_mandate_id),
        "rr": _u(p.auto_run_represented_id), "re": _u(p.auto_run_enabled_by), "ro": p.auto_run_on_ready, "ar": p.add_read_bills,
        "pa": _u(p.purchase_agent_id), "pm": _u(p.purchase_mandate_id), "pr": _u(p.purchase_represented_id), "pe": _u(p.purchase_enabled_by), "pl": p.purchase_limit,
        "aa": _u(p.audit_agent_id), "ae": _u(p.audit_enabled_by), "by": uuid.UUID(by), "n": now, "v": expected_version,
    }  # fmt: skip
    if expected_version == 0:
        res = await conn.execute(
            text(
                "INSERT INTO agent.payables_policy (tenant_id, currency, agent_limit, two_person_limit, duplicate_window_days, match_tolerance_pct, bank_hold_hours, "
                "auto_run_agent_id, auto_run_mandate_id, auto_run_represented_id, auto_run_enabled_by, auto_run_on_ready, add_read_bills, "
                "purchase_agent_id, purchase_mandate_id, purchase_represented_id, purchase_enabled_by, purchase_limit, audit_agent_id, audit_enabled_by, version, updated_by, updated_at) "
                "VALUES (:t, :c, :al, :tl, :dw, :mt, :bh, :ra, :rm, :rr, :re, :ro, :ar, :pa, :pm, :pr, :pe, :pl, :aa, :ae, 1, :by, :n) ON CONFLICT (tenant_id) DO NOTHING"
            ),
            params,
        )
    else:
        res = await conn.execute(
            text(
                "UPDATE agent.payables_policy SET currency = :c, agent_limit = :al, two_person_limit = :tl, duplicate_window_days = :dw, match_tolerance_pct = :mt, "
                "bank_hold_hours = :bh, auto_run_agent_id = :ra, auto_run_mandate_id = :rm, auto_run_represented_id = :rr, auto_run_enabled_by = :re, "
                "auto_run_on_ready = :ro, add_read_bills = :ar, purchase_agent_id = :pa, purchase_mandate_id = :pm, "
                "purchase_represented_id = :pr, purchase_enabled_by = :pe, purchase_limit = :pl, "
                "audit_agent_id = :aa, audit_enabled_by = :ae, "
                "version = version + 1, updated_by = :by, updated_at = :n WHERE tenant_id = :t AND version = :v"
            ),
            params,
        )
    return bool(res.rowcount)


async def set_payer(
    conn: AsyncConnection, *, sealed: str, masked: str, name: str, by: str, now: datetime
) -> bool:
    res = await conn.execute(
        text(
            "UPDATE agent.payables_policy SET payer_sealed = :s, payer_masked = :m, payer_name = :nm, version = version + 1, updated_by = :by, updated_at = :n"
        ),
        {"s": sealed, "m": masked, "nm": name, "by": uuid.UUID(by), "n": now},
    )
    return bool(res.rowcount)


# ---------------------------------------------------------------- bills

_BILL = (
    "b.bill_id, b.vendor, b.vendor_key, b.reference, b.reference_key, b.amount, b.currency, b.status, b.created_by, b.created_at, b.approved_by, "
    "b.approved_on_behalf_of, b.approved_action_id, b.approved_at, b.approved_by_type, b.supplier_id, b.description, b.issue_date, b.due_date, b.subtotal, "
    "b.tax_amount, b.cost_centre, b.po_id, b.document_id, b.source, b.checks, b.approvals_needed, b.approval_round, b.held_from, b.hold_reason, "
    "b.recommended_by, b.recommended_action_id, b.recommended_at, b.closed_by, b.closed_at, b.close_reason, b.version, b.updated_at, "
    "s.name AS supplier_name, s.status AS supplier_status, s.verified AS supplier_verified, p.po_number"
)
_FROM = "agent.payable_bill b LEFT JOIN agent.supplier s ON s.supplier_id = b.supplier_id LEFT JOIN agent.purchase_request p ON p.request_id = b.po_id"


def _bill(r: Any) -> dict[str, Any]:
    m = r._mapping
    return {
        "bill_id": str(m["bill_id"]), "vendor": m["vendor"], "vendor_key": m["vendor_key"], "reference": m["reference"], "reference_key": m["reference_key"],
        "amount": str(m["amount"]), "currency": m["currency"], "status": m["status"], "created_by": str(m["created_by"]), "created_at": _iso(m["created_at"]),
        "approved_by": _s(m["approved_by"]), "approved_on_behalf_of": _s(m["approved_on_behalf_of"]), "approved_action_id": _s(m["approved_action_id"]),
        "approved_at": _iso(m["approved_at"]), "approved_by_type": m["approved_by_type"], "supplier_id": _s(m["supplier_id"]), "supplier_name": m["supplier_name"],
        "supplier_status": m["supplier_status"], "supplier_verified": m["supplier_verified"], "description": m["description"], "issue_date": _iso(m["issue_date"]),
        "due_date": _iso(m["due_date"]), "subtotal": _money(m["subtotal"]), "tax_amount": _money(m["tax_amount"]), "cost_centre": m["cost_centre"],
        "po_id": _s(m["po_id"]), "po_number": m["po_number"], "document_id": _s(m["document_id"]), "source": m["source"], "checks": list(m["checks"] or []),
        "approvals_needed": m["approvals_needed"], "approval_round": m["approval_round"], "held_from": m["held_from"], "hold_reason": m["hold_reason"],
        "recommended_by": _s(m["recommended_by"]), "recommended_action_id": _s(m["recommended_action_id"]), "recommended_at": _iso(m["recommended_at"]),
        "closed_by": _s(m["closed_by"]), "closed_at": _iso(m["closed_at"]), "close_reason": m["close_reason"], "version": m["version"],
        "updated_at": _iso(m["updated_at"]),
    }  # fmt: skip


async def insert_bill(
    conn: AsyncConnection, tenant_id: str, inp: BillInput, *, created_by: str, status: str, source: str, document_id: str | None, now: datetime,
) -> dict[str, Any] | None:  # fmt: skip
    """None when this supplier already has a live bill with this reference (normalised)."""
    row = (
        await conn.execute(
            text(
                "INSERT INTO agent.payable_bill (bill_id, tenant_id, vendor, vendor_key, reference, reference_key, amount, currency, status, created_by, "
                "supplier_id, description, issue_date, due_date, subtotal, tax_amount, cost_centre, po_id, document_id, source, created_at, updated_at) "
                "VALUES (:b, :t, :v, :vk, :r, :rk, :a, :c, :st, :u, :sup, :d, :id, :dd, :sub, :tax, :cc, :po, :doc, :src, :n, :n) "
                "ON CONFLICT (tenant_id, vendor_key, reference_key) WHERE status NOT IN ('REJECTED') DO NOTHING RETURNING bill_id"
            ),
            {
                "b": uuid.uuid4(), "t": uuid.UUID(tenant_id), "v": inp.vendor, "vk": name_key(inp.vendor), "r": inp.reference, "rk": reference_key(inp.reference),
                "a": inp.amount, "c": inp.currency, "st": status, "u": uuid.UUID(created_by), "sup": _u(inp.supplier_id), "d": inp.description,
                "id": inp.issue_date, "dd": inp.due_date, "sub": inp.subtotal, "tax": inp.tax_amount, "cc": inp.cost_centre, "po": _u(inp.po_id),
                "doc": _u(document_id), "src": source, "n": now,
            },
        )
    ).first()  # fmt: skip
    return await get_bill(conn, str(row.bill_id), lock=False) if row else None


async def get_bill(
    conn: AsyncConnection, bill_id: str, *, lock: bool = True
) -> dict[str, Any] | None:
    row = (
        await conn.execute(
            text(
                f"SELECT {_BILL} FROM {_FROM} WHERE b.bill_id = :b"
                + (" FOR UPDATE OF b" if lock else "")
            ),
            {"b": uuid.UUID(bill_id)},
        )
    ).first()
    return _bill(row) if row else None


async def list_bills(
    conn: AsyncConnection,
    *,
    status: str | None = None,
    supplier_id: str | None = None,
    limit: int = 200,
) -> list[dict[str, Any]]:
    where: list[str] = []
    params: dict[str, Any] = {"n": limit}
    if status:
        where.append("b.status = :st")
        params["st"] = status
    if supplier_id:
        where.append("b.supplier_id = :sup")
        params["sup"] = uuid.UUID(supplier_id)
    clause = f" WHERE {' AND '.join(where)}" if where else ""
    rows = await conn.execute(
        text(f"SELECT {_BILL} FROM {_FROM}{clause} ORDER BY b.created_at DESC LIMIT :n"), params
    )
    return [_bill(r) for r in rows]


async def update_bill_details(
    conn: AsyncConnection, bill_id: str, inp: BillInput, *, expected_version: int, now: datetime
) -> bool:
    """A person corrects a draft (or a pending bill nobody decided yet): the details, never the status."""
    res = await conn.execute(
        text(
            "UPDATE agent.payable_bill SET vendor = :v, vendor_key = :vk, reference = :r, reference_key = :rk, amount = :a, currency = :c, supplier_id = :sup, "
            "description = :d, issue_date = :id, due_date = :dd, subtotal = :sub, tax_amount = :tax, cost_centre = :cc, po_id = :po, "
            "version = version + 1, updated_at = :n WHERE bill_id = :b AND version = :ver"
        ),
        {
            "v": inp.vendor, "vk": name_key(inp.vendor), "r": inp.reference, "rk": reference_key(inp.reference), "a": inp.amount, "c": inp.currency,
            "sup": _u(inp.supplier_id), "d": inp.description, "id": inp.issue_date, "dd": inp.due_date, "sub": inp.subtotal, "tax": inp.tax_amount,
            "cc": inp.cost_centre, "po": _u(inp.po_id), "n": now, "b": uuid.UUID(bill_id), "ver": expected_version,
        },
    )  # fmt: skip
    return bool(res.rowcount)


async def link_supplier(
    conn: AsyncConnection, bill_id: str, supplier_id: str, *, expected_version: int, now: datetime
) -> bool:
    """Link a bill that names no supplier to the register entry its vendor name matches: the bill's other details are not touched."""
    res = await conn.execute(
        text(
            "UPDATE agent.payable_bill SET supplier_id = :sup, version = version + 1, updated_at = :n "
            "WHERE bill_id = :b AND version = :ver AND supplier_id IS NULL"
        ),
        {"sup": uuid.UUID(supplier_id), "n": now, "b": uuid.UUID(bill_id), "ver": expected_version},
    )
    return bool(res.rowcount)


_MOVABLE = frozenset(
    {
        "approved_by", "approved_on_behalf_of", "approved_action_id", "approved_at", "approved_by_type", "checks", "approvals_needed", "approval_round",
        "held_from", "hold_reason", "recommended_by", "recommended_action_id", "recommended_at", "closed_by", "closed_at", "close_reason",
    }
)  # fmt: skip
_UUID_COLS = frozenset(
    {
        "approved_by",
        "approved_on_behalf_of",
        "approved_action_id",
        "recommended_by",
        "recommended_action_id",
        "closed_by",
    }
)


async def move_bill(
    conn: AsyncConnection,
    bill_id: str,
    *,
    expected_version: int,
    status: str,
    now: datetime,
    **fields: Any,
) -> bool:
    """Change the status (and the named lifecycle fields) of the bill read at `expected_version`. False when it changed in between."""
    unknown = set(fields) - _MOVABLE
    if unknown:
        raise ValueError(f"not a lifecycle field: {sorted(unknown)}")
    sets, params = (
        ["status = :st", "version = version + 1", "updated_at = :n"],
        {"st": status, "n": now, "b": uuid.UUID(bill_id), "ver": expected_version},
    )
    for k, v in fields.items():
        if k == "checks":
            sets.append("checks = CAST(:checks AS jsonb)")
            params["checks"] = json.dumps(v)
            continue
        sets.append(f"{k} = :{k}")
        params[k] = _u(v) if k in _UUID_COLS and isinstance(v, str) else v
    res = await conn.execute(
        text(
            f"UPDATE agent.payable_bill SET {', '.join(sets)} WHERE bill_id = :b AND version = :ver"
        ),
        params,
    )
    return bool(res.rowcount)


async def add_bill_event(
    conn: AsyncConnection, tenant_id: str, bill_id: str, *, event: str, from_status: str | None, to_status: str, actor: str | None, actor_type: str,
    action_id: str | None = None, reason: str | None = None, data: Mapping[str, Any] | None = None, now: datetime,
) -> None:  # fmt: skip
    await conn.execute(
        text(
            "INSERT INTO agent.payable_bill_event (event_id, tenant_id, bill_id, event, from_status, to_status, actor, actor_type, action_id, reason, data, at) "
            "VALUES (:e, :t, :b, :ev, :f, :to, :a, :at, :x, :r, CAST(:d AS jsonb), :n)"
        ),
        {
            "e": uuid.uuid4(), "t": uuid.UUID(tenant_id), "b": uuid.UUID(bill_id), "ev": event, "f": from_status, "to": to_status, "a": _u(actor),
            "at": actor_type, "x": _u(action_id), "r": reason, "d": json.dumps(dict(data or {}), default=str), "n": now,
        },
    )  # fmt: skip


async def bill_events(conn: AsyncConnection, bill_id: str) -> list[dict[str, Any]]:
    rows = await conn.execute(
        text(
            "SELECT event, from_status, to_status, actor, actor_type, action_id, reason, data, at FROM agent.payable_bill_event WHERE bill_id = :b ORDER BY at, event_id"
        ),
        {"b": uuid.UUID(bill_id)},
    )
    return [
        {
            "event": r.event, "from_status": r.from_status, "to_status": r.to_status, "actor": _s(r.actor), "actor_type": r.actor_type,
            "action_id": _s(r.action_id), "reason": r.reason, "data": dict(r.data or {}), "at": _iso(r.at),
        }
        for r in rows
    ]  # fmt: skip


async def add_approval(
    conn: AsyncConnection,
    tenant_id: str,
    bill_id: str,
    *,
    round_no: int,
    approver: str,
    decision_id: str | None,
    now: datetime,
) -> bool:
    res = await conn.execute(
        text(
            "INSERT INTO agent.payable_bill_approval (bill_id, tenant_id, approver, round, decision_id, at) VALUES (:b, :t, :a, :r, :d, :n) ON CONFLICT DO NOTHING"
        ),
        {
            "b": uuid.UUID(bill_id),
            "t": uuid.UUID(tenant_id),
            "a": uuid.UUID(approver),
            "r": round_no,
            "d": decision_id,
            "n": now,
        },
    )
    return bool(res.rowcount)


async def approvals(
    conn: AsyncConnection, bill_id: str, round_no: int | None = None
) -> list[dict[str, Any]]:
    sql = "SELECT approver, round, decision_id, at FROM agent.payable_bill_approval WHERE bill_id = :b"
    params: dict[str, Any] = {"b": uuid.UUID(bill_id)}
    if round_no is not None:
        sql += " AND round = :r"
        params["r"] = round_no
    rows = await conn.execute(text(sql + " ORDER BY at"), params)
    return [
        {
            "approver": str(r.approver),
            "round": r.round,
            "decision_id": r.decision_id,
            "at": _iso(r.at),
        }
        for r in rows
    ]


async def bill_approvers(conn: AsyncConnection, bill_ids: Sequence[str]) -> dict[str, set[str]]:
    """Everyone who approved each bill (people, every round, and the agent that approved it), for the release rule."""
    out: dict[str, set[str]] = {b: set() for b in bill_ids}
    if not bill_ids:
        return out
    ids = [uuid.UUID(b) for b in bill_ids]
    for r in await conn.execute(
        text("SELECT bill_id, approver FROM agent.payable_bill_approval WHERE bill_id = ANY(:b)"),
        {"b": ids},
    ):
        out[str(r.bill_id)].add(str(r.approver))
    for r in await conn.execute(
        text(
            "SELECT bill_id, approved_by FROM agent.payable_bill WHERE bill_id = ANY(:b) AND approved_by IS NOT NULL"
        ),
        {"b": ids},
    ):
        out[str(r.bill_id)].add(str(r.approved_by))
    return out


async def duplicate_references(
    conn: AsyncConnection,
    *,
    bill_id: str,
    vendor_key: str,
    supplier_id: str | None,
    amount: Decimal,
    currency: str,
    since: datetime,
) -> list[str]:
    """The bill numbers of other live bills from the same supplier for the same amount inside the window, oldest first, so a person
    can tell which bill this one may repeat."""
    rows = (
        await conn.execute(
            text(
                "SELECT reference FROM agent.payable_bill WHERE bill_id <> :b AND amount = :a AND currency = :c AND created_at >= :since "
                "AND status NOT IN ('REJECTED', 'VOIDED') AND (vendor_key = :vk OR (CAST(:sup AS uuid) IS NOT NULL AND supplier_id = CAST(:sup AS uuid))) "
                "ORDER BY created_at, bill_id LIMIT 20"
            ),
            {
                "b": uuid.UUID(bill_id),
                "a": amount,
                "c": currency,
                "since": since,
                "vk": vendor_key,
                "sup": _u(supplier_id),
            },
        )
    ).all()
    return [str(r.reference) for r in rows]


async def billed_against_order(
    conn: AsyncConnection, po_id: str, *, exclude_bill: str | None
) -> Decimal:
    row = (
        await conn.execute(
            text(
                "SELECT coalesce(sum(amount), 0) AS s FROM agent.payable_bill WHERE po_id = :p AND status NOT IN ('REJECTED', 'VOIDED') "
                "AND (CAST(:x AS uuid) IS NULL OR bill_id <> CAST(:x AS uuid))"
            ),
            {"p": uuid.UUID(po_id), "x": _u(exclude_bill)},
        )
    ).first()
    return Decimal(row.s) if row else Decimal(0)


async def pending_bills(conn: AsyncConnection, *, limit: int) -> list[str]:
    rows = await conn.execute(
        text(
            "SELECT bill_id FROM agent.payable_bill WHERE status = 'PENDING' ORDER BY created_at LIMIT :n"
        ),
        {"n": limit},
    )
    return [str(r.bill_id) for r in rows]


# ---------------------------------------------------------------- suppliers

_SUPPLIER = (
    "supplier_id, name, name_key, country, registration_number, tax_id, email, status, block_reason, verified, verification_ref, verified_by, verified_at, "
    "bank_masked, bank_fingerprint, bank_country, bank_confirmed_at, bank_hold_until, created_by, created_at, updated_at, version"
)


def _supplier(r: Any) -> dict[str, Any]:
    m = r._mapping
    return {
        "supplier_id": str(m["supplier_id"]), "name": m["name"], "name_key": m["name_key"], "country": m["country"], "registration_number": m["registration_number"],
        "tax_id": m["tax_id"], "email": m["email"], "status": m["status"], "block_reason": m["block_reason"], "verified": m["verified"],
        "verification_ref": m["verification_ref"], "verified_by": _s(m["verified_by"]), "verified_at": _iso(m["verified_at"]), "bank_masked": m["bank_masked"],
        "has_bank": m["bank_fingerprint"] is not None, "bank_fingerprint": m["bank_fingerprint"], "bank_country": m["bank_country"],
        "bank_confirmed_at": _iso(m["bank_confirmed_at"]), "bank_hold_until": _iso(m["bank_hold_until"]), "created_by": str(m["created_by"]),
        "created_at": _iso(m["created_at"]), "updated_at": _iso(m["updated_at"]), "version": m["version"],
    }  # fmt: skip


async def insert_supplier(
    conn: AsyncConnection,
    tenant_id: str,
    fields: Mapping[str, Any],
    *,
    created_by: str,
    now: datetime,
) -> dict[str, Any] | None:
    """None when the company already has a supplier with this name (normalised)."""
    row = (
        await conn.execute(
            text(
                "INSERT INTO agent.supplier (supplier_id, tenant_id, name, name_key, country, registration_number, tax_id, email, created_by, created_at, updated_at) "
                "VALUES (:s, :t, :nm, :k, :c, :rn, :tx, :e, :u, :n, :n) ON CONFLICT (tenant_id, name_key) DO NOTHING RETURNING supplier_id"
            ),
            {
                "s": uuid.uuid4(), "t": uuid.UUID(tenant_id), "nm": fields["name"], "k": name_key(fields["name"]), "c": fields.get("country"),
                "rn": fields.get("registration_number"), "tx": fields.get("tax_id"), "e": fields.get("email"), "u": uuid.UUID(created_by), "n": now,
            },
        )
    ).first()  # fmt: skip
    return await get_supplier(conn, str(row.supplier_id), lock=False) if row else None


async def get_supplier(
    conn: AsyncConnection, supplier_id: str, *, lock: bool = True
) -> dict[str, Any] | None:
    row = (
        await conn.execute(
            text(
                f"SELECT {_SUPPLIER} FROM agent.supplier WHERE supplier_id = :s"
                + (" FOR UPDATE" if lock else "")
            ),
            {"s": uuid.UUID(supplier_id)},
        )
    ).first()
    return _supplier(row) if row else None


async def supplier_sealed_bank(conn: AsyncConnection, supplier_id: str) -> str | None:
    row = (
        await conn.execute(
            text("SELECT bank_sealed FROM agent.supplier WHERE supplier_id = :s"),
            {"s": uuid.UUID(supplier_id)},
        )
    ).first()
    return row.bank_sealed if row else None


async def find_supplier_by_name(conn: AsyncConnection, name: str) -> dict[str, Any] | None:
    row = (
        await conn.execute(
            text(f"SELECT {_SUPPLIER} FROM agent.supplier WHERE name_key = :k"),
            {"k": name_key(name)},
        )
    ).first()
    return _supplier(row) if row else None


async def list_suppliers(conn: AsyncConnection, *, limit: int = 500) -> list[dict[str, Any]]:
    rows = await conn.execute(
        text(f"SELECT {_SUPPLIER} FROM agent.supplier ORDER BY name LIMIT :n"), {"n": limit}
    )
    return [_supplier(r) for r in rows]


async def update_supplier(
    conn: AsyncConnection, supplier_id: str, *, expected_version: int, now: datetime, **fields: Any
) -> bool:
    allowed = {
        "name", "country", "registration_number", "tax_id", "email", "status", "block_reason", "verified", "verification_ref", "verified_by", "verified_at",
        "bank_sealed", "bank_masked", "bank_fingerprint", "bank_country", "bank_confirmed_at", "bank_hold_until",
    }  # fmt: skip
    unknown = set(fields) - allowed
    if unknown:
        raise ValueError(f"not a supplier field: {sorted(unknown)}")
    sets, params = (
        ["version = version + 1", "updated_at = :n"],
        {"n": now, "s": uuid.UUID(supplier_id), "ver": expected_version},
    )
    for k, v in fields.items():
        sets.append(f"{k} = :{k}")
        params[k] = _u(v) if k == "verified_by" and isinstance(v, str) else v
        if k == "name":
            sets.append("name_key = :name_key")
            params["name_key"] = name_key(v)
    res = await conn.execute(
        text(
            f"UPDATE agent.supplier SET {', '.join(sets)} WHERE supplier_id = :s AND version = :ver"
        ),
        params,
    )
    return bool(res.rowcount)


async def bank_shared_count(conn: AsyncConnection, fingerprint: str | None, *, exclude: str) -> int:
    if not fingerprint:
        return 0
    row = (
        await conn.execute(
            text(
                "SELECT count(*) AS n FROM agent.supplier WHERE bank_fingerprint = :f AND supplier_id <> :s AND status = 'ACTIVE'"
            ),
            {"f": fingerprint, "s": uuid.UUID(exclude)},
        )
    ).first()
    return int(row.n) if row else 0


async def insert_bank_change(
    conn: AsyncConnection, tenant_id: str, supplier_id: str, *, sealed: str, masked: str, fingerprint: str, country: str, reason: str, by: str, now: datetime,
) -> str | None:  # fmt: skip
    """None when a change is already waiting for this supplier."""
    row = (
        await conn.execute(
            text(
                "INSERT INTO agent.supplier_bank_change (change_id, tenant_id, supplier_id, new_sealed, new_masked, new_fingerprint, new_country, reason, requested_by, requested_at) "
                "VALUES (:c, :t, :s, :ns, :nm, :nf, :nc, :r, :u, :n) ON CONFLICT (supplier_id) WHERE status = 'REQUESTED' DO NOTHING RETURNING change_id"
            ),
            {
                "c": uuid.uuid4(), "t": uuid.UUID(tenant_id), "s": uuid.UUID(supplier_id), "ns": sealed, "nm": masked, "nf": fingerprint, "nc": country,
                "r": reason, "u": uuid.UUID(by), "n": now,
            },
        )
    ).first()  # fmt: skip
    return str(row.change_id) if row else None


_CHANGE = "change_id, supplier_id, status, new_sealed, new_masked, new_fingerprint, new_country, reason, requested_by, requested_at, decided_by, decided_at, decision_reason"


def _change(r: Any, *, with_sealed: bool = False) -> dict[str, Any]:
    out = {
        "change_id": str(r.change_id), "supplier_id": str(r.supplier_id), "status": r.status, "new_masked": r.new_masked, "new_country": r.new_country,
        "new_fingerprint": r.new_fingerprint, "reason": r.reason, "requested_by": str(r.requested_by), "requested_at": _iso(r.requested_at),
        "decided_by": _s(r.decided_by), "decided_at": _iso(r.decided_at), "decision_reason": r.decision_reason,
    }  # fmt: skip
    if with_sealed:
        out["new_sealed"] = r.new_sealed
    return out


async def get_bank_change(conn: AsyncConnection, change_id: str) -> dict[str, Any] | None:
    row = (
        await conn.execute(
            text(
                f"SELECT {_CHANGE} FROM agent.supplier_bank_change WHERE change_id = :c FOR UPDATE"
            ),
            {"c": uuid.UUID(change_id)},
        )
    ).first()
    return _change(row, with_sealed=True) if row else None


async def bank_changes(
    conn: AsyncConnection, *, supplier_id: str | None = None, open_only: bool = False
) -> list[dict[str, Any]]:
    where, params = [], {}
    if supplier_id:
        where.append("supplier_id = :s")
        params["s"] = uuid.UUID(supplier_id)
    if open_only:
        where.append("status = 'REQUESTED'")
    clause = f" WHERE {' AND '.join(where)}" if where else ""
    rows = await conn.execute(
        text(
            f"SELECT {_CHANGE} FROM agent.supplier_bank_change{clause} ORDER BY requested_at DESC LIMIT 200"
        ),
        params,
    )
    return [_change(r) for r in rows]


async def decide_bank_change(
    conn: AsyncConnection,
    change_id: str,
    *,
    status: str,
    by: str,
    reason: str | None,
    now: datetime,
) -> bool:
    res = await conn.execute(
        text(
            "UPDATE agent.supplier_bank_change SET status = :st, decided_by = :u, decided_at = :n, decision_reason = :r WHERE change_id = :c AND status = 'REQUESTED'"
        ),
        {"st": status, "u": uuid.UUID(by), "n": now, "r": reason, "c": uuid.UUID(change_id)},
    )
    return bool(res.rowcount)


# ---------------------------------------------------------------- documents


async def insert_document(
    conn: AsyncConnection, tenant_id: str, *, document_id: str, file_name: str, content_type: str, size: int, sha256: str, scanner: str, content: bytes,
    wrapped: bytes, kek_id: str, kek_version: int, ocr_engine: str | None, ocr_text: str | None, ocr_fields: Mapping[str, Any], by: str, now: datetime,
) -> bool:  # fmt: skip
    """False when the company already uploaded this exact file."""
    res = await conn.execute(
        text(
            "INSERT INTO agent.payable_document (document_id, tenant_id, file_name, content_type, size_bytes, sha256, scan_state, scanner, content, wrapped_dek, "
            "kek_id, kek_version, ocr_engine, ocr_text, ocr_fields, uploaded_by, uploaded_at) VALUES (:d, :t, :f, :ct, :sz, :h, 'CLEAN', :sc, :c, :w, :k, :kv, "
            ":oe, :ot, CAST(:of AS jsonb), :u, :n) ON CONFLICT (tenant_id, sha256) DO NOTHING"
        ),
        {
            "d": uuid.UUID(document_id), "t": uuid.UUID(tenant_id), "f": file_name, "ct": content_type, "sz": size, "h": sha256, "sc": scanner, "c": content,
            "w": wrapped, "k": kek_id, "kv": kek_version, "oe": ocr_engine, "ot": ocr_text, "of": json.dumps(dict(ocr_fields), default=str),
            "u": uuid.UUID(by), "n": now,
        },
    )  # fmt: skip
    return bool(res.rowcount)


async def document_by_hash(conn: AsyncConnection, sha256: str) -> str | None:
    row = (
        await conn.execute(
            text("SELECT document_id FROM agent.payable_document WHERE sha256 = :h"), {"h": sha256}
        )
    ).first()
    return str(row.document_id) if row else None


async def get_document(
    conn: AsyncConnection, document_id: str, *, with_content: bool = False
) -> dict[str, Any] | None:
    cols = "document_id, tenant_id, file_name, content_type, size_bytes, sha256, scanner, ocr_engine, ocr_text, ocr_fields, uploaded_by, uploaded_at"
    if with_content:
        cols += ", content, wrapped_dek, kek_id, kek_version"
    row = (
        await conn.execute(
            text(f"SELECT {cols} FROM agent.payable_document WHERE document_id = :d"),
            {"d": uuid.UUID(document_id)},
        )
    ).first()
    if row is None:
        return None
    m = dict(row._mapping)
    m["document_id"], m["tenant_id"], m["uploaded_by"] = (
        str(m["document_id"]),
        str(m["tenant_id"]),
        str(m["uploaded_by"]),
    )
    m["uploaded_at"] = _iso(m["uploaded_at"])
    m["ocr_fields"] = dict(m["ocr_fields"] or {})
    return m


# ---------------------------------------------------------------- purchase orders

_ORDER = (
    "request_id, vendor, description, amount, currency, status, requested_by, requested_by_type, on_behalf_of, mandate_id, action_id, created_at, "
    "supplier_id, po_number, received_amount, approved_by, approved_at, decided_reason, ordered_at, closed_at, version, updated_at"
)


def _order(r: Any) -> dict[str, Any]:
    m = r._mapping
    return {
        "request_id": str(m["request_id"]), "vendor": m["vendor"], "description": m["description"], "amount": str(m["amount"]), "currency": m["currency"],
        "status": m["status"], "requested_by": str(m["requested_by"]), "requested_by_type": m["requested_by_type"], "on_behalf_of": _s(m["on_behalf_of"]),
        "mandate_id": _s(m["mandate_id"]), "action_id": _s(m["action_id"]), "created_at": _iso(m["created_at"]), "supplier_id": _s(m["supplier_id"]),
        "po_number": m["po_number"], "received_amount": str(m["received_amount"]), "approved_by": _s(m["approved_by"]), "approved_at": _iso(m["approved_at"]),
        "decided_reason": m["decided_reason"], "ordered_at": _iso(m["ordered_at"]), "closed_at": _iso(m["closed_at"]), "version": m["version"],
        "updated_at": _iso(m["updated_at"]),
    }  # fmt: skip


async def insert_order_by_person(
    conn: AsyncConnection, tenant_id: str, *, vendor: str, description: str, amount: Decimal, currency: str, supplier_id: str | None, by: str, now: datetime,
) -> dict[str, Any]:  # fmt: skip
    rid = uuid.uuid4()
    await conn.execute(
        text(
            "INSERT INTO agent.purchase_request (request_id, tenant_id, vendor, description, amount, currency, requested_by, requested_by_type, supplier_id, created_at, updated_at) "
            "VALUES (:r, :t, :v, :d, :a, :c, :u, 'HUMAN', :s, :n, :n)"
        ),
        {
            "r": rid,
            "t": uuid.UUID(tenant_id),
            "v": vendor,
            "d": description,
            "a": amount,
            "c": currency,
            "u": uuid.UUID(by),
            "s": _u(supplier_id),
            "n": now,
        },
    )
    got = await get_order(conn, str(rid), lock=False)
    assert got is not None
    return got


async def order_repeated(
    conn: AsyncConnection,
    *,
    request_id: str,
    supplier_id: str,
    amount: Decimal,
    currency: str,
    since: datetime,
) -> bool:
    """Another live request of the same amount from this supplier since `since`."""
    return bool(
        (
            await conn.execute(
                text(
                    "SELECT EXISTS (SELECT 1 FROM agent.purchase_request WHERE supplier_id = :s AND amount = :a AND currency = :c "
                    "AND request_id <> :r AND created_at >= :since AND status NOT IN ('REJECTED', 'CANCELLED'))"
                ),
                {
                    "s": uuid.UUID(supplier_id),
                    "a": amount,
                    "c": currency,
                    "r": uuid.UUID(request_id),
                    "since": since,
                },
            )
        ).scalar()
    )


async def set_order_supplier(conn: AsyncConnection, request_id: str, supplier_id: str) -> None:
    await conn.execute(
        text(
            "UPDATE agent.purchase_request SET supplier_id = :s WHERE request_id = :r AND supplier_id IS NULL"
        ),
        {"s": uuid.UUID(supplier_id), "r": uuid.UUID(request_id)},
    )


async def get_order(
    conn: AsyncConnection, request_id: str, *, lock: bool = True
) -> dict[str, Any] | None:
    row = (
        await conn.execute(
            text(
                f"SELECT {_ORDER} FROM agent.purchase_request WHERE request_id = :r"
                + (" FOR UPDATE" if lock else "")
            ),
            {"r": uuid.UUID(request_id)},
        )
    ).first()
    return _order(row) if row else None


async def list_orders(
    conn: AsyncConnection, *, status: str | None = None, limit: int = 200
) -> list[dict[str, Any]]:
    clause, params = (
        ("", {"n": limit}) if not status else (" WHERE status = :st", {"n": limit, "st": status})
    )
    rows = await conn.execute(
        text(
            f"SELECT {_ORDER} FROM agent.purchase_request{clause} ORDER BY created_at DESC LIMIT :n"
        ),
        params,
    )
    return [_order(r) for r in rows]


async def move_order(
    conn: AsyncConnection,
    request_id: str,
    *,
    expected_version: int,
    status: str,
    now: datetime,
    **fields: Any,
) -> bool:
    allowed = {
        "approved_by",
        "approved_at",
        "decided_reason",
        "ordered_at",
        "closed_at",
        "po_number",
        "received_amount",
        "supplier_id",
    }
    unknown = set(fields) - allowed
    if unknown:
        raise ValueError(f"not an order field: {sorted(unknown)}")
    sets, params = (
        ["status = :st", "version = version + 1", "updated_at = :n"],
        {"st": status, "n": now, "r": uuid.UUID(request_id), "ver": expected_version},
    )
    for k, v in fields.items():
        sets.append(f"{k} = :{k}")
        params[k] = _u(v) if k in ("approved_by", "supplier_id") and isinstance(v, str) else v
    res = await conn.execute(
        text(
            f"UPDATE agent.purchase_request SET {', '.join(sets)} WHERE request_id = :r AND version = :ver"
        ),
        params,
    )
    return bool(res.rowcount)


async def add_order_event(
    conn: AsyncConnection, tenant_id: str, request_id: str, *, event: str, from_status: str | None, to_status: str, actor: str | None, actor_type: str,
    action_id: str | None = None, reason: str | None = None, data: Mapping[str, Any] | None = None, now: datetime,
) -> None:  # fmt: skip
    await conn.execute(
        text(
            "INSERT INTO agent.purchase_order_event (event_id, tenant_id, request_id, event, from_status, to_status, actor, actor_type, action_id, reason, data, at) "
            "VALUES (:e, :t, :r, :ev, :f, :to, :a, :at, :x, :rs, CAST(:d AS jsonb), :n)"
        ),
        {
            "e": uuid.uuid4(), "t": uuid.UUID(tenant_id), "r": uuid.UUID(request_id), "ev": event, "f": from_status, "to": to_status, "a": _u(actor),
            "at": actor_type, "x": _u(action_id), "rs": reason, "d": json.dumps(dict(data or {}), default=str), "n": now,
        },
    )  # fmt: skip


async def order_events(conn: AsyncConnection, request_id: str) -> list[dict[str, Any]]:
    rows = await conn.execute(
        text(
            "SELECT event, from_status, to_status, actor, actor_type, action_id, reason, data, at FROM agent.purchase_order_event WHERE request_id = :r ORDER BY at, event_id"
        ),
        {"r": uuid.UUID(request_id)},
    )
    return [
        {
            "event": r.event, "from_status": r.from_status, "to_status": r.to_status, "actor": _s(r.actor), "actor_type": r.actor_type,
            "action_id": _s(r.action_id), "reason": r.reason, "data": dict(r.data or {}), "at": _iso(r.at),
        }
        for r in rows
    ]  # fmt: skip


async def next_po_number(conn: AsyncConnection, now: datetime) -> str:
    row = (
        await conn.execute(
            text("SELECT count(*) AS n FROM agent.purchase_request WHERE po_number LIKE :p"),
            {"p": f"PO-{now:%Y%m}-%"},
        )
    ).first()
    return f"PO-{now:%Y%m}-{(int(row.n) if row else 0) + 1:04d}"


# ---------------------------------------------------------------- payment batches

_BATCH = (
    "batch_id, status, currency, total, bill_count, pay_on, prepared_by, prepared_by_type, prepared_action_id, prepared_at, released_by, released_at, "
    "release_decision, exported_format, exported_by, exported_at, export_sha256, paid_by, paid_at, bank_reference, cancelled_by, cancelled_at, cancel_reason, version"
)


def _batch(r: Any) -> dict[str, Any]:
    m = dict(r._mapping)
    for k in (
        "batch_id",
        "prepared_by",
        "prepared_action_id",
        "released_by",
        "exported_by",
        "paid_by",
        "cancelled_by",
    ):
        m[k] = _s(m[k])
    for k in ("prepared_at", "released_at", "exported_at", "paid_at", "cancelled_at", "pay_on"):
        m[k] = _iso(m[k])
    m["total"] = str(m["total"])
    return m


async def insert_batch(
    conn: AsyncConnection, tenant_id: str, *, currency: str, total: Decimal, items: Sequence[Mapping[str, Any]], pay_on: date | None, by: str, by_type: str,
    action_id: str | None, now: datetime,
) -> str | None:  # fmt: skip
    """None when a bill is already in another live batch."""
    bid = uuid.uuid4()
    await conn.execute(
        text(
            "INSERT INTO agent.payment_batch (batch_id, tenant_id, currency, total, bill_count, pay_on, prepared_by, prepared_by_type, prepared_action_id, prepared_at) "
            "VALUES (:b, :t, :c, :tot, :cnt, :po, :u, :ut, :x, :n)"
        ),
        {
            "b": bid, "t": uuid.UUID(tenant_id), "c": currency, "tot": total, "cnt": len(items), "po": pay_on, "u": uuid.UUID(by), "ut": by_type,
            "x": _u(action_id), "n": now,
        },
    )  # fmt: skip
    for it in items:
        res = await conn.execute(
            text(
                "INSERT INTO agent.payment_item (batch_id, bill_id, tenant_id, supplier_id, amount, currency, bank_fingerprint) "
                "VALUES (:b, :bill, :t, :s, :a, :c, :f) ON CONFLICT (bill_id) WHERE live DO NOTHING"
            ),
            {
                "b": bid, "bill": uuid.UUID(it["bill_id"]), "t": uuid.UUID(tenant_id), "s": uuid.UUID(it["supplier_id"]), "a": it["amount"],
                "c": it["currency"], "f": it["bank_fingerprint"],
            },
        )  # fmt: skip
        if not res.rowcount:
            return None
    return str(bid)


async def get_batch(
    conn: AsyncConnection, batch_id: str, *, lock: bool = True
) -> dict[str, Any] | None:
    row = (
        await conn.execute(
            text(
                f"SELECT {_BATCH} FROM agent.payment_batch WHERE batch_id = :b"
                + (" FOR UPDATE" if lock else "")
            ),
            {"b": uuid.UUID(batch_id)},
        )
    ).first()
    return _batch(row) if row else None


async def list_batches(conn: AsyncConnection, *, limit: int = 100) -> list[dict[str, Any]]:
    rows = await conn.execute(
        text(f"SELECT {_BATCH} FROM agent.payment_batch ORDER BY prepared_at DESC LIMIT :n"),
        {"n": limit},
    )
    return [_batch(r) for r in rows]


async def batch_items(conn: AsyncConnection, batch_id: str) -> list[dict[str, Any]]:
    rows = await conn.execute(
        text(
            "SELECT i.bill_id, i.supplier_id, i.amount, i.currency, i.bank_fingerprint AS fp_then, i.live, b.status AS bill_status, b.reference, b.vendor, "
            "s.name AS supplier_name, s.status AS supplier_status, s.bank_fingerprint AS fp_now, s.bank_masked, s.bank_hold_until "
            "FROM agent.payment_item i JOIN agent.payable_bill b ON b.bill_id = i.bill_id JOIN agent.supplier s ON s.supplier_id = i.supplier_id "
            "WHERE i.batch_id = :b ORDER BY s.name, b.reference"
        ),
        {"b": uuid.UUID(batch_id)},
    )
    return [
        {
            "bill_id": str(r.bill_id), "supplier_id": str(r.supplier_id), "amount": r.amount, "currency": r.currency, "fp_then": r.fp_then, "live": r.live,
            "bill_status": r.bill_status, "reference": r.reference, "vendor": r.vendor, "supplier_name": r.supplier_name, "supplier_status": r.supplier_status,
            "fp_now": r.fp_now, "bank_masked": r.bank_masked, "bank_hold_until": r.bank_hold_until,
        }
        for r in rows
    ]  # fmt: skip


async def move_batch(
    conn: AsyncConnection, batch_id: str, *, expected_version: int, status: str, **fields: Any
) -> bool:
    allowed = {
        "released_by", "released_at", "release_decision", "exported_format", "exported_by", "exported_at", "export_sha256", "paid_by", "paid_at",
        "bank_reference", "cancelled_by", "cancelled_at", "cancel_reason",
    }  # fmt: skip
    unknown = set(fields) - allowed
    if unknown:
        raise ValueError(f"not a batch field: {sorted(unknown)}")
    sets, params = (
        ["status = :st", "version = version + 1"],
        {"st": status, "b": uuid.UUID(batch_id), "ver": expected_version},
    )
    for k, v in fields.items():
        sets.append(f"{k} = :{k}")
        params[k] = (
            _u(v)
            if k in ("released_by", "exported_by", "paid_by", "cancelled_by") and isinstance(v, str)
            else v
        )
    res = await conn.execute(
        text(
            f"UPDATE agent.payment_batch SET {', '.join(sets)} WHERE batch_id = :b AND version = :ver"
        ),
        params,
    )
    return bool(res.rowcount)


async def retire_batch_items(conn: AsyncConnection, batch_id: str) -> None:
    """A cancelled batch lets go of its bills, so they can go into another."""
    await conn.execute(
        text("UPDATE agent.payment_item SET live = false WHERE batch_id = :b"),
        {"b": uuid.UUID(batch_id)},
    )


async def approved_unbatched(
    conn: AsyncConnection,
    *,
    currency: str | None,
    supplier_id: str | None,
    due_by: date | None,
    limit: int,
) -> list[str]:
    where = [
        "b.status = 'APPROVED'",
        "NOT EXISTS (SELECT 1 FROM agent.payment_item i WHERE i.bill_id = b.bill_id AND i.live)",
    ]
    params: dict[str, Any] = {"n": limit}
    if currency:
        where.append("b.currency = :c")
        params["c"] = currency
    if supplier_id:
        where.append("b.supplier_id = :s")
        params["s"] = uuid.UUID(supplier_id)
    if due_by:
        where.append("(b.due_date IS NULL OR b.due_date <= :d)")
        params["d"] = due_by
    rows = await conn.execute(
        text(
            f"SELECT b.bill_id FROM agent.payable_bill b WHERE {' AND '.join(where)} ORDER BY b.due_date NULLS LAST, b.created_at LIMIT :n"
        ),
        params,
    )
    return [str(r.bill_id) for r in rows]
