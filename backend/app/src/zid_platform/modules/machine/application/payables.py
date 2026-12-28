"""Accounts payable for agents (CR-190): bills, the company policy, suppliers and their bank details, uploaded bills.

People add bills (typed, uploaded and read by OCR, or through the API), suppliers and bank details. The `invoices.approve` tool lets an agent
approve a bill only inside the company's agent band, its own mandate and with every check passing; anything else goes to people with the agent's
findings. People approve (two different people above the two-person band, never whoever added the bill), hold, reject, void or reopen.

Nothing here moves money. Every change is a row in the bill's append-only history and an audit record that names the actor.
"""

from __future__ import annotations

import hashlib
import hmac
from collections.abc import Awaitable, Callable, Mapping
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from typing import Any

from sqlalchemy.ext.asyncio import AsyncConnection

from zid_platform.modules.evidence.ports import EvidenceClass
from zid_platform.modules.machine.application.agents import _record
from zid_platform.modules.machine.domain import payables as pd
from zid_platform.modules.machine.domain.payables import BillStatus, PayablesError
from zid_platform.modules.machine.infrastructure import payables_store as store

Sealer = Callable[
    [str, str, Mapping[str, str], Mapping[str, object]], Awaitable[str]
]  # (tenant, purpose, binding, payload) -> sealed, no lifetime
Opener = Callable[[str, str, Mapping[str, str], str], Awaitable[dict[str, object]]]
BANK_PURPOSE = "payables-bank-details"


def _now(now: datetime | None) -> datetime:
    return now or datetime.now(UTC)


async def _audit(
    conn: AsyncConnection, tenant_id: str, name: str, target_type: str, target_id: str, actor: str | None, data: dict[str, Any], *,
    actor_type: str = "HUMAN", evidence: EvidenceClass = EvidenceClass.E2, event: bool = False,
) -> None:  # fmt: skip
    await _record(
        conn, tenant_id, name=name, event=event, aggregate_type=target_type, aggregate_id=target_id, actor=actor, data=data, evidence=evidence,
        actor_type=actor_type,
    )  # fmt: skip


# ---------------------------------------------------------------- policy


async def get_policy(conn: AsyncConnection) -> dict[str, Any]:
    p, payer = await store.load_policy(conn)
    return policy_view(p, payer)


def policy_view(p: pd.PayablesPolicy, payer: Mapping[str, Any]) -> dict[str, Any]:
    return {
        "currency": p.currency, "agent_limit": str(p.agent_limit), "two_person_limit": str(p.two_person_limit),
        "duplicate_window_days": p.duplicate_window_days, "match_tolerance_pct": str(p.match_tolerance_pct), "bank_hold_hours": p.bank_hold_hours,
        "auto_run": (
            {"agent_id": p.auto_run_agent_id, "mandate_id": p.auto_run_mandate_id, "represented_principal_id": p.auto_run_represented_id,
             "enabled_by": p.auto_run_enabled_by}
            if p.auto_run_agent_id else None
        ),
        "purchase_run": (
            {"agent_id": p.purchase_agent_id, "mandate_id": p.purchase_mandate_id, "represented_principal_id": p.purchase_represented_id,
             "limit": str(p.purchase_limit), "enabled_by": p.purchase_enabled_by}
            if p.purchase_agent_id else None
        ),
        "audit_run": {"agent_id": p.audit_agent_id, "enabled_by": p.audit_enabled_by} if p.audit_agent_id else None,
        "auto_run_on_ready": p.auto_run_on_ready, "add_read_bills": p.add_read_bills,
        "payer": {"name": payer.get("name"), "account": payer.get("masked")} if payer.get("masked") else None,
        "is_default": p.is_default, "version": p.version, "updated_by": p.updated_by, "updated_at": p.updated_at.isoformat() if p.updated_at else None,
    }  # fmt: skip


async def set_policy(
    conn: AsyncConnection,
    tenant_id: str,
    raw: Mapping[str, Any],
    *,
    by: str,
    now: datetime | None = None,
) -> dict[str, Any]:
    now = _now(now)
    current, _ = await store.load_policy(conn)
    expected = raw.get("version")
    if expected is not None and expected != current.version:
        raise PayablesError(
            "POLICY_CHANGED", "someone changed the policy since you read it; read it again"
        )
    changed = pd.policy_from(raw, current)
    if "auto_run" in raw:
        changed = replace(changed, auto_run_enabled_by=by if changed.auto_run_agent_id else None)
    if "purchase_run" in raw:
        changed = replace(changed, purchase_enabled_by=by if changed.purchase_agent_id else None)
    if "audit_run" in raw:
        changed = replace(changed, audit_enabled_by=by if changed.audit_agent_id else None)
    if not await store.save_policy(
        conn, tenant_id, changed, by=by, expected_version=current.version, now=now
    ):
        raise PayablesError(
            "POLICY_CHANGED", "someone changed the policy since you read it; read it again"
        )
    await _audit(
        conn, tenant_id, "payables.policy.changed", "payables_policy", tenant_id, by,
        {"currency": changed.currency, "agent_limit": str(changed.agent_limit), "two_person_limit": str(changed.two_person_limit),
         "auto_run": bool(changed.auto_run_agent_id), "purchase_agent": bool(changed.purchase_agent_id), "purchase_limit": str(changed.purchase_limit), "audit_agent": bool(changed.audit_agent_id), "auto_run_on_ready": changed.auto_run_on_ready, "add_read_bills": changed.add_read_bills},
        evidence=EvidenceClass.E3,
    )  # fmt: skip
    return await get_policy(conn)


async def set_payer(
    conn: AsyncConnection, tenant_id: str, raw: Mapping[str, Any], *, by: str, seal: Sealer, now: datetime | None = None,
) -> dict[str, Any]:  # fmt: skip
    """The company's own paying account, used in the bank file. Sealed like a supplier's; shown masked."""
    now = _now(now)
    details = pd.bank_details(raw)
    current, _ = await store.load_policy(conn)
    if current.is_default:  # the paying account lives in the policy row: save the defaults first
        await store.save_policy(conn, tenant_id, current, by=by, expected_version=0, now=now)
    sealed = await seal(tenant_id, BANK_PURPOSE, {"owner": "payer"}, details.as_json())
    await store.set_payer(
        conn, sealed=sealed, masked=details.masked(), name=details.account_name, by=by, now=now
    )
    await _audit(
        conn,
        tenant_id,
        "payables.payer.changed",
        "payables_policy",
        tenant_id,
        by,
        {"account_mask": details.masked()},
        evidence=EvidenceClass.E3,
    )
    return await get_policy(conn)


# ---------------------------------------------------------------- facts and checks


def fingerprint(pepper: bytes, tenant_id: str, details: pd.BankDetails) -> str:
    """The same account gives the same value inside one company; the value says nothing about the account without the cell's key."""
    key = pepper or b"zid-payables-bank-fingerprint"
    return hmac.new(
        key, f"{tenant_id}|{details.fingerprint_source()}".encode(), hashlib.sha256
    ).hexdigest()


async def facts_for(
    conn: AsyncConnection, bill: Mapping[str, Any], policy: pd.PayablesPolicy, now: datetime
) -> pd.BillFacts:
    amount, currency = Decimal(bill["amount"]), bill["currency"]
    supplier: pd.SupplierFacts | None = None
    if bill.get("supplier_id"):
        s = await store.get_supplier(conn, bill["supplier_id"], lock=False)
        if s is not None:
            supplier = pd.SupplierFacts(
                supplier_id=s["supplier_id"], status=s["status"], verified=s["verified"],
                bank_hold_until=datetime.fromisoformat(s["bank_hold_until"]) if s["bank_hold_until"] else None,
                bank_shared_with=await store.bank_shared_count(conn, s["bank_fingerprint"], exclude=s["supplier_id"]),
            )  # fmt: skip
    order: pd.OrderFacts | None = None
    if bill.get("po_id"):
        o = await store.get_order(conn, bill["po_id"], lock=False)
        if o is not None:
            order = pd.OrderFacts(
                po_id=o["request_id"], status=o["status"], supplier_id=o["supplier_id"], currency=o["currency"], amount=Decimal(o["amount"]),
                received_amount=Decimal(o["received_amount"]), billed_other=await store.billed_against_order(conn, o["request_id"], exclude_bill=bill["bill_id"]),
            )  # fmt: skip
    dupes = await store.duplicate_references(
        conn, bill_id=bill["bill_id"], vendor_key=bill["vendor_key"], supplier_id=bill.get("supplier_id"), amount=amount, currency=currency,
        since=now - timedelta(days=policy.duplicate_window_days),
    ) if policy.duplicate_window_days else []  # fmt: skip
    return pd.BillFacts(
        amount=amount, currency=currency, supplier=supplier, order=order, duplicates=len(dupes), duplicate_of=tuple(dupes),
        subtotal=Decimal(bill["subtotal"]) if bill.get("subtotal") else None, tax_amount=Decimal(bill["tax_amount"]) if bill.get("tax_amount") else None,
        due_date=datetime.fromisoformat(bill["due_date"]).date() if bill.get("due_date") else None,
    )  # fmt: skip


async def route_for(
    conn: AsyncConnection,
    bill: Mapping[str, Any],
    now: datetime,
    extra: tuple[pd.Finding, ...] = (),
) -> tuple[pd.Route, pd.PayablesPolicy]:
    policy, _ = await store.load_policy(conn)
    return pd.route(await facts_for(conn, bill, policy, now), policy, now, extra), policy


def _checks(r: pd.Route) -> list[dict[str, str]]:
    return [x.as_json() for x in r.findings]


# ---------------------------------------------------------------- bills: people


async def _supplier_for(conn: AsyncConnection, inp: pd.BillInput) -> pd.BillInput:
    """A named supplier must exist; an unnamed one is linked when the vendor's name matches one in the register."""
    if inp.supplier_id:
        s = await store.get_supplier(conn, inp.supplier_id, lock=False)
        if s is None:
            raise PayablesError("SUPPLIER_NOT_FOUND", "no such supplier")
        return replace(inp, vendor=s["name"])
    s = await store.find_supplier_by_name(conn, inp.vendor)
    return replace(inp, supplier_id=s["supplier_id"], vendor=s["name"]) if s else inp


async def _order_for(conn: AsyncConnection, inp: pd.BillInput) -> None:
    if inp.po_id and await store.get_order(conn, inp.po_id, lock=False) is None:
        raise PayablesError("ORDER_NOT_FOUND", "no such purchase order")


async def add_bill(
    conn: AsyncConnection, tenant_id: str, raw: Mapping[str, Any], *, by: str, source: str = "MANUAL", document_id: str | None = None,
    now: datetime | None = None,
) -> dict[str, Any]:  # fmt: skip
    """A person adds a bill. It starts PENDING with its checks worked out, ready for an agent or a person."""
    now = _now(now)
    inp = await _supplier_for(conn, pd.bill_input(raw))
    await _order_for(conn, inp)
    bill = await store.insert_bill(
        conn,
        tenant_id,
        inp,
        created_by=by,
        status=BillStatus.PENDING.value,
        source=source,
        document_id=document_id,
        now=now,
    )
    if bill is None:
        raise PayablesError("BILL_EXISTS", "this supplier already has a bill with this reference")
    r, _ = await route_for(conn, bill, now)
    await store.move_bill(
        conn,
        bill["bill_id"],
        expected_version=bill["version"],
        status=BillStatus.PENDING.value,
        now=now,
        checks=_checks(r),
        approvals_needed=r.approvals_needed,
    )
    await store.add_bill_event(
        conn, tenant_id, bill["bill_id"], event="ADDED", from_status=None, to_status="PENDING", actor=by, actor_type="HUMAN",
        data={"source": source, "checks": r.reasons}, now=now,
    )  # fmt: skip
    await _audit(
        conn,
        tenant_id,
        "payables.bill.added",
        "payable_bill",
        bill["bill_id"],
        by,
        {"source": source, "currency": inp.currency, "amount": str(inp.amount)},
    )
    return await bill_view(conn, bill["bill_id"])


async def edit_bill(
    conn: AsyncConnection,
    tenant_id: str,
    bill_id: str,
    raw: Mapping[str, Any],
    *,
    by: str,
    now: datetime | None = None,
) -> dict[str, Any]:
    """Correct a bill nobody has decided yet. Its checks are worked out again."""
    now = _now(now)
    bill = await _bill(conn, bill_id)
    if bill["status"] != BillStatus.PENDING.value:
        raise PayablesError(
            "BILL_NOT_EDITABLE", "only a pending bill can be corrected; reopen or reject it instead"
        )
    _expect(bill, raw)
    inp = await _supplier_for(conn, pd.bill_input(raw))
    await _order_for(conn, inp)
    try:
        ok = await store.update_bill_details(
            conn, bill_id, inp, expected_version=bill["version"], now=now
        )
    except Exception as e:  # the normalised supplier and reference now clash with another live bill
        if "payable_bill_unique_reference" in str(e):
            raise PayablesError(
                "BILL_EXISTS", "this supplier already has a bill with this reference"
            ) from e
        raise
    if not ok:
        raise PayablesError("BILL_CHANGED", "the bill changed since you read it")
    fresh = await _bill(conn, bill_id)
    r, _ = await route_for(conn, fresh, now)
    await store.move_bill(
        conn,
        bill_id,
        expected_version=fresh["version"],
        status=fresh["status"],
        now=now,
        checks=_checks(r),
        approvals_needed=r.approvals_needed,
    )
    await store.add_bill_event(
        conn,
        tenant_id,
        bill_id,
        event="EDITED",
        from_status=bill["status"],
        to_status=bill["status"],
        actor=by,
        actor_type="HUMAN",
        now=now,
    )
    await _audit(
        conn,
        tenant_id,
        "payables.bill.edited",
        "payable_bill",
        bill_id,
        by,
        {"amount": str(inp.amount), "currency": inp.currency},
    )
    return await bill_view(conn, bill_id)


async def _bill(conn: AsyncConnection, bill_id: str) -> dict[str, Any]:
    bill = await store.get_bill(conn, bill_id)
    if bill is None:
        raise PayablesError("BILL_NOT_FOUND", "no such bill")
    return bill


def _expect(row: Mapping[str, Any], raw: Mapping[str, Any]) -> None:
    v = raw.get("expected_version")
    if v is not None and v != row["version"]:
        raise PayablesError("BILL_CHANGED", "the bill changed since you read it; read it again")


async def _move(
    conn: AsyncConnection, tenant_id: str, bill: Mapping[str, Any], target: BillStatus, *, event: str, actor: str | None, actor_type: str, now: datetime,
    action_id: str | None = None, reason: str | None = None, data: Mapping[str, Any] | None = None, **fields: Any,
) -> None:  # fmt: skip
    pd.check_bill_move(bill["status"], target)
    if not await store.move_bill(
        conn,
        bill["bill_id"],
        expected_version=bill["version"],
        status=target.value,
        now=now,
        **fields,
    ):
        raise PayablesError("BILL_CHANGED", "the bill changed since you read it")
    await store.add_bill_event(
        conn, tenant_id, bill["bill_id"], event=event, from_status=bill["status"], to_status=target.value, actor=actor, actor_type=actor_type,
        action_id=action_id, reason=reason, data=data, now=now,
    )  # fmt: skip


_UNDECIDED = frozenset(
    {BillStatus.PENDING.value, BillStatus.AWAITING_APPROVAL.value, BillStatus.ON_HOLD.value}
)


async def _link_named_supplier(
    conn: AsyncConnection, tenant_id: str, bill: dict[str, Any], *, by: str, now: datetime
) -> dict[str, Any]:
    """A bill added before its supplier was in the register names no supplier. When the supplier has been added since, and the bill is
    still undecided, link it now, the same way adding the bill would have. The link is a line in the bill's history."""
    if bill.get("supplier_id") or bill["status"] not in _UNDECIDED:
        return bill
    s = await store.find_supplier_by_name(conn, bill["vendor"])
    if s is None:
        return bill
    if not await store.link_supplier(
        conn, bill["bill_id"], s["supplier_id"], expected_version=bill["version"], now=now
    ):
        raise PayablesError("BILL_CHANGED", "the bill was changed by someone else; open it again")
    await store.add_bill_event(conn, tenant_id, bill["bill_id"], event="SUPPLIER_LINKED", from_status=bill["status"], to_status=bill["status"], actor=by,
                               actor_type="HUMAN", data={"supplier_id": s["supplier_id"]}, now=now)  # fmt: skip
    return await _bill(conn, bill["bill_id"])


async def recheck(
    conn: AsyncConnection, tenant_id: str, bill_id: str, *, by: str, now: datetime | None = None
) -> dict[str, Any]:
    """Work the checks out again (after a supplier was verified or a delivery received). A bill waiting for people whose checks now all pass
    goes back to PENDING, so an agent may take it again."""
    now = _now(now)
    bill = await _bill(conn, bill_id)
    bill = await _link_named_supplier(conn, tenant_id, bill, by=by, now=now)
    r, _ = await route_for(conn, bill, now)
    if (
        bill["status"] == BillStatus.AWAITING_APPROVAL.value
        and r.agent_may_approve
        and not await store.approvals(conn, bill_id, bill["approval_round"])
    ):
        await _move(conn, tenant_id, bill, BillStatus.PENDING, event="RETURNED_TO_AGENT", actor=by, actor_type="HUMAN", now=now, checks=_checks(r),
                    approvals_needed=r.approvals_needed)  # fmt: skip
    else:
        await store.move_bill(
            conn,
            bill_id,
            expected_version=bill["version"],
            status=bill["status"],
            now=now,
            checks=_checks(r),
            approvals_needed=r.approvals_needed,
        )
        await store.add_bill_event(conn, tenant_id, bill_id, event="RECHECKED", from_status=bill["status"], to_status=bill["status"], actor=by,
                                   actor_type="HUMAN", data={"checks": r.reasons}, now=now)  # fmt: skip
    return await bill_view(conn, bill_id)


LimitCheck = Callable[
    [Decimal, str], Awaitable[str | None]
]  # (amount, currency) -> None when the person may approve that much, else the refusal code
LIMIT_DETAIL = {
    "APPROVAL_LIMIT_EXCEEDED": "this is more than the amount you were given the right to approve",
    "APPROVAL_LIMIT_CURRENCY": "you were given an approval limit in a different currency",
}


async def person_approve(
    conn: AsyncConnection, tenant_id: str, bill_id: str, *, by: str, decision_id: str | None, raw: Mapping[str, Any] | None = None, now: datetime | None = None,
    limit_check: LimitCheck | None = None,
) -> dict[str, Any]:  # fmt: skip
    """One person's approval. Below the two-person band it approves the bill; above it, the second different person does.
    `limit_check` is the person's own approval limit, when they were given one by the Owner (CR-195)."""
    now = _now(now)
    bill = await _bill(conn, bill_id)
    _expect(bill, raw or {})
    if limit_check is not None and (
        over := await limit_check(Decimal(str(bill["amount"])), str(bill["currency"]))
    ):
        raise PayablesError(over, LIMIT_DETAIL.get(over, ""))
    r, _ = await route_for(conn, bill, now)
    round_no = bill["approval_round"]
    done = [a["approver"] for a in await store.approvals(conn, bill_id, round_no)]
    why = pd.person_approval_problem(
        person_id=by,
        added_by=bill["created_by"],
        approved_this_round=done,
        route_now=r,
        status=bill["status"],
    )
    if why:
        raise PayablesError(why, {
            "BILL_NOT_OPEN": "this bill is not waiting for a decision",
            "BILL_BLOCKED": "a check blocks every approval (a blocked supplier); fix it or reject the bill",
            "APPROVER_ADDED_BILL": "whoever added a bill does not approve it",
            "APPROVER_ALREADY_APPROVED": "you already approved this bill; a second, different person must approve it",
        }[why])  # fmt: skip
    await store.add_approval(
        conn, tenant_id, bill_id, round_no=round_no, approver=by, decision_id=decision_id, now=now
    )
    needed = max(r.approvals_needed, bill["approvals_needed"])
    if len(done) + 1 >= needed:
        await _move(
            conn, tenant_id, bill, BillStatus.APPROVED, event="APPROVED", actor=by, actor_type="HUMAN", now=now, data={"approvals": len(done) + 1, "needed": needed},
            approved_by=by, approved_at=now, approved_by_type="HUMAN", approved_action_id=None, approved_on_behalf_of=None, checks=_checks(r), approvals_needed=needed,
        )  # fmt: skip
        await _audit(conn, tenant_id, "payables.bill.approved", "payable_bill", bill_id, by, {"approvals": len(done) + 1, "amount": bill["amount"], "currency": bill["currency"]},
                     evidence=EvidenceClass.E3, event=True)  # fmt: skip
    else:
        target = BillStatus.AWAITING_APPROVAL
        if bill["status"] == target.value:
            await store.move_bill(
                conn,
                bill_id,
                expected_version=bill["version"],
                status=target.value,
                now=now,
                approvals_needed=needed,
                checks=_checks(r),
            )
            await store.add_bill_event(conn, tenant_id, bill_id, event="FIRST_APPROVAL", from_status=target.value, to_status=target.value, actor=by,
                                       actor_type="HUMAN", data={"needed": needed}, now=now)  # fmt: skip
        else:
            await _move(conn, tenant_id, bill, target, event="FIRST_APPROVAL", actor=by, actor_type="HUMAN", now=now, data={"needed": needed},
                        approvals_needed=needed, checks=_checks(r))  # fmt: skip
        await _audit(
            conn,
            tenant_id,
            "payables.bill.first_approval",
            "payable_bill",
            bill_id,
            by,
            {
                "bill_id": bill_id,
                "needed": needed,
                "amount": bill["amount"],
                "currency": bill["currency"],
            },
            event=True,  # tells the approvers that a second, different person is needed
        )
    return await bill_view(conn, bill_id)


async def person_close(
    conn: AsyncConnection, tenant_id: str, bill_id: str, action: str, *, by: str, reason: str | None, raw: Mapping[str, Any] | None = None,
    now: datetime | None = None,
) -> dict[str, Any]:  # fmt: skip
    """hold, release, reject, void (an approved bill that will never be paid) or reopen (an approved bill goes back to people, its approvals spent)."""
    now = _now(now)
    bill = await _bill(conn, bill_id)
    _expect(bill, raw or {})
    why = pd.clean_text(
        reason, "reason", 500, required=action in ("hold", "reject", "void", "reopen")
    )
    status = BillStatus(bill["status"])
    if action == "hold":
        await _move(
            conn,
            tenant_id,
            bill,
            BillStatus.ON_HOLD,
            event="HELD",
            actor=by,
            actor_type="HUMAN",
            now=now,
            reason=why,
            held_from=status.value,
            hold_reason=why,
        )
    elif action == "release":
        if status is not BillStatus.ON_HOLD:
            raise PayablesError("BILL_NOT_HELD", "the bill is not on hold")
        back = BillStatus(bill["held_from"])
        r, _ = await route_for(conn, bill, now)
        await _move(conn, tenant_id, bill, back, event="RELEASED", actor=by, actor_type="HUMAN", now=now, reason=why, held_from=None, hold_reason=None,
                    checks=_checks(r))  # fmt: skip
    elif action == "reject":
        await _move(conn, tenant_id, bill, BillStatus.REJECTED, event="REJECTED", actor=by, actor_type="HUMAN", now=now, reason=why, closed_by=by, closed_at=now,
                    close_reason=why, held_from=None)  # fmt: skip
    elif action == "void":
        await _move(
            conn,
            tenant_id,
            bill,
            BillStatus.VOIDED,
            event="VOIDED",
            actor=by,
            actor_type="HUMAN",
            now=now,
            reason=why,
            closed_by=by,
            closed_at=now,
            close_reason=why,
        )
    elif action == "reopen":
        if status is not BillStatus.APPROVED:
            raise PayablesError("BILL_NOT_APPROVED", "only an approved bill is reopened")
        r, _ = await route_for(conn, bill, now)
        await _move(
            conn, tenant_id, bill, BillStatus.AWAITING_APPROVAL, event="REOPENED", actor=by, actor_type="HUMAN", now=now, reason=why,
            approved_by=None, approved_at=None, approved_by_type=None, approved_action_id=None, approved_on_behalf_of=None,
            approval_round=bill["approval_round"] + 1, checks=_checks(r), approvals_needed=r.approvals_needed,
        )  # fmt: skip
    else:
        raise PayablesError(
            "ARGUMENT_INVALID", "the action is hold, release, reject, void or reopen"
        )
    await _audit(
        conn,
        tenant_id,
        f"payables.bill.{action}",
        "payable_bill",
        bill_id,
        by,
        {"from": status.value},
        evidence=EvidenceClass.E3 if action in ("void", "reopen") else EvidenceClass.E2,
    )
    return await bill_view(conn, bill_id)


async def bill_view(conn: AsyncConnection, bill_id: str) -> dict[str, Any]:
    bill = await store.get_bill(conn, bill_id, lock=False)
    if bill is None:
        raise PayablesError("BILL_NOT_FOUND", "no such bill")
    bill["approvals"] = await store.approvals(conn, bill_id, bill["approval_round"])
    return bill


async def bill_detail(conn: AsyncConnection, bill_id: str) -> dict[str, Any]:
    out = await bill_view(conn, bill_id)
    out["history"] = await store.bill_events(conn, bill_id)
    out["all_approvals"] = await store.approvals(conn, bill_id)
    return out


# ---------------------------------------------------------------- bills: the agent (invoices.approve)


async def agent_decides(
    conn: AsyncConnection, tenant_id: str, bill_id: str, *, agent_id: str, on_behalf_of: str | None, action: Mapping[str, Any],
    held: Mapping[str, Any] | None, now: datetime,
) -> tuple[str, str, dict[str, Any]]:  # fmt: skip
    """What `invoices.approve` does once the gateway allowed the call. (outcome, downstream reference, result for the agent).

    The agent approves only a PENDING bill whose checks all pass, inside the company's agent band, with its mandate holding exactly the bill's
    amount (`held`: the reservation of this action). Otherwise the bill goes to people with the agent's findings, the outcome is FAILED (the
    approval did not happen) and the held amount is given back."""
    bill = await store.get_bill(conn, bill_id)
    if bill is None:
        return "FAILED", "BILL_NOT_FOUND", {"error": "BILL_NOT_FOUND"}
    if bill["status"] != BillStatus.PENDING.value:
        return "FAILED", "BILL_NOT_PENDING", {"error": "BILL_NOT_PENDING", "status": bill["status"]}
    if not action.get("mandate_id"):
        return "FAILED", "MANDATE_REQUIRED", {"error": "MANDATE_REQUIRED"}
    extra: list[pd.Finding] = []
    if held is None:
        extra.append(pd.mandate_finding(str(action.get("hold_refused") or "MANDATE_NOT_HELD")))
    elif (
        str(held.get("status")) != "RESERVED"
        or held.get("currency") != bill["currency"]
        or Decimal(str(held.get("requested_value"))) != Decimal(bill["amount"])
    ):
        extra.append(pd.mandate_finding("MANDATE_NOT_HELD"))
    r, policy = await route_for(conn, bill, now, tuple(extra))
    if r.blocked:
        await store.move_bill(
            conn,
            bill_id,
            expected_version=bill["version"],
            status=bill["status"],
            now=now,
            checks=_checks(r),
            approvals_needed=r.approvals_needed,
        )
        return "FAILED", "BILL_BLOCKED", {"error": "BILL_BLOCKED", "checks": _checks(r)}
    action_id = str(action["action_id"])
    if r.agent_may_approve:
        await _move(
            conn, tenant_id, bill, BillStatus.APPROVED, event="APPROVED", actor=agent_id, actor_type="AGENT", now=now, action_id=action_id,
            reason=f"The agent approved it: every check passed and {bill['amount']} {bill['currency']} is inside the agent's limit of {policy.agent_limit} {policy.currency}.",
            data={
                "amount": str(bill["amount"]), "currency": bill["currency"], "agent_limit": str(policy.agent_limit), "findings": len(r.findings),
                "mandate_id": str(action.get("mandate_id")), "on_behalf_of": on_behalf_of, "approvals_needed": r.approvals_needed,
            },
            approved_by=agent_id, approved_on_behalf_of=on_behalf_of, approved_action_id=action_id, approved_at=now, approved_by_type="AGENT",
            checks=_checks(r), approvals_needed=r.approvals_needed, recommended_by=agent_id, recommended_action_id=action_id, recommended_at=now,
        )  # fmt: skip
        await _audit(conn, tenant_id, "payables.bill.approved", "payable_bill", bill_id, agent_id,
                     {"by_agent": True, "amount": bill["amount"], "currency": bill["currency"], "action_id": action_id},
                     actor_type="AGENT", evidence=EvidenceClass.E3, event=True)  # fmt: skip
        return (
            "EXECUTED",
            f"bill:{bill_id}",
            {"bill_id": bill_id, "status": "APPROVED", "checks": _checks(r)},
        )
    await _move(
        conn, tenant_id, bill, BillStatus.AWAITING_APPROVAL, event="SENT_TO_PEOPLE", actor=agent_id, actor_type="AGENT", now=now, action_id=action_id,
        data={"checks": r.reasons}, checks=_checks(r), approvals_needed=r.approvals_needed, recommended_by=agent_id, recommended_action_id=action_id,
        recommended_at=now,
    )  # fmt: skip
    await _audit(conn, tenant_id, "payables.bill.sent_to_people", "payable_bill", bill_id, agent_id, {"bill_id": bill_id, "agent_id": agent_id, "checks": r.reasons, "action_id": action_id,
                 "amount": bill["amount"], "currency": bill["currency"]}, actor_type="AGENT", event=True)  # fmt: skip
    return (
        "FAILED",
        "SENT_TO_PEOPLE",
        {
            "bill_id": bill_id,
            "status": "AWAITING_APPROVAL",
            "sent_to_people": True,
            "checks": _checks(r),
        },
    )


async def bill_value(conn: AsyncConnection, bill_id: str) -> tuple[str, str] | None:
    """(amount, currency) the agent's mandate must hold to approve this bill; None for no such bill."""
    bill = await store.get_bill(conn, bill_id, lock=False)
    return (bill["amount"], bill["currency"]) if bill else None


# ---------------------------------------------------------------- suppliers


def _supplier_fields(raw: Mapping[str, Any], *, partial: bool) -> dict[str, Any]:
    out: dict[str, Any] = {}
    if not partial or "name" in raw:
        out["name"] = pd.clean_text(raw.get("name"), "name", 160)
    for key, limit in (("registration_number", 64), ("tax_id", 64), ("email", 254)):
        if key in raw or not partial:
            out[key] = pd.clean_text(raw.get(key), key, limit, required=False)
    if "country" in raw or not partial:
        c = raw.get("country")
        if c not in (None, "") and (
            not isinstance(c, str) or len(c) != 2 or not c.isupper() or not c.isalpha()
        ):
            raise PayablesError("ARGUMENT_INVALID", "country is two capital letters, e.g. IN")
        out["country"] = c or None
    if out.get("email") and "@" not in out["email"]:
        raise PayablesError("ARGUMENT_INVALID", "email is an email address")
    return out


def supplier_view(s: Mapping[str, Any]) -> dict[str, Any]:
    return {k: v for k, v in s.items() if k != "bank_fingerprint"}


async def add_supplier(
    conn: AsyncConnection,
    tenant_id: str,
    raw: Mapping[str, Any],
    *,
    by: str,
    now: datetime | None = None,
) -> dict[str, Any]:
    now = _now(now)
    s = await store.insert_supplier(
        conn, tenant_id, _supplier_fields(raw, partial=False), created_by=by, now=now
    )
    if s is None:
        raise PayablesError(
            "SUPPLIER_EXISTS", "a supplier with this name is already in the register"
        )
    await _audit(
        conn,
        tenant_id,
        "payables.supplier.added",
        "supplier",
        s["supplier_id"],
        by,
        {"country": s["country"]},
    )
    return supplier_view(s)


async def _supplier(
    conn: AsyncConnection, supplier_id: str, raw: Mapping[str, Any] | None = None
) -> dict[str, Any]:
    s = await store.get_supplier(conn, supplier_id)
    if s is None:
        raise PayablesError("SUPPLIER_NOT_FOUND", "no such supplier")
    v = (raw or {}).get("expected_version")
    if v is not None and v != s["version"]:
        raise PayablesError(
            "SUPPLIER_CHANGED", "the supplier changed since you read it; read it again"
        )
    return s


async def edit_supplier(
    conn: AsyncConnection, tenant_id: str, supplier_id: str, raw: Mapping[str, Any], *, by: str, now: datetime | None = None,
) -> dict[str, Any]:  # fmt: skip
    """Details only. A change of name or registration number takes back a verification: someone must verify it again."""
    now = _now(now)
    s = await _supplier(conn, supplier_id, raw)
    fields = _supplier_fields(raw, partial=True)
    if (
        any(k in fields and fields[k] != s[k] for k in ("name", "registration_number", "country"))
        and s["verified"]
    ):
        fields.update(verified=False, verification_ref=None, verified_by=None, verified_at=None)
    try:
        ok = await store.update_supplier(
            conn, supplier_id, expected_version=s["version"], now=now, **fields
        )
    except Exception as e:
        if "supplier_tenant_id_name_key_key" in str(e):
            raise PayablesError(
                "SUPPLIER_EXISTS", "a supplier with this name is already in the register"
            ) from e
        raise
    if not ok:
        raise PayablesError("SUPPLIER_CHANGED", "the supplier changed since you read it")
    await _audit(
        conn,
        tenant_id,
        "payables.supplier.edited",
        "supplier",
        supplier_id,
        by,
        {"fields": sorted(fields)},
    )
    got = await store.get_supplier(conn, supplier_id, lock=False)
    assert got is not None
    return supplier_view(got)


async def supplier_status(
    conn: AsyncConnection, tenant_id: str, supplier_id: str, action: str, raw: Mapping[str, Any], *, by: str, now: datetime | None = None,
) -> dict[str, Any]:  # fmt: skip
    """block (with a reason), unblock, verify (with what was checked: a company check, a registry record) or unverify."""
    now = _now(now)
    s = await _supplier(conn, supplier_id, raw)
    if action == "block":
        fields: dict[str, Any] = {
            "status": "BLOCKED",
            "block_reason": pd.clean_text(raw.get("reason"), "reason", 500),
        }
    elif action == "unblock":
        fields = {"status": "ACTIVE", "block_reason": None}
    elif action == "verify":
        fields = {
            "verified": True,
            "verification_ref": pd.clean_text(raw.get("verification_ref"), "verification_ref", 200),
            "verified_by": by,
            "verified_at": now,
        }
    elif action == "unverify":
        fields = {
            "verified": False,
            "verification_ref": None,
            "verified_by": None,
            "verified_at": None,
        }
    else:
        raise PayablesError("ARGUMENT_INVALID", "the action is block, unblock, verify or unverify")
    if not await store.update_supplier(
        conn, supplier_id, expected_version=s["version"], now=now, **fields
    ):
        raise PayablesError("SUPPLIER_CHANGED", "the supplier changed since you read it")
    await _audit(
        conn,
        tenant_id,
        f"payables.supplier.{action}",
        "supplier",
        supplier_id,
        by,
        {"action": action},
        evidence=EvidenceClass.E3,
    )
    got = await store.get_supplier(conn, supplier_id, lock=False)
    assert got is not None
    return supplier_view(got)


async def request_bank_change(
    conn: AsyncConnection, tenant_id: str, supplier_id: str, raw: Mapping[str, Any], *, by: str, seal: Sealer, pepper: bytes, now: datetime | None = None,
) -> dict[str, Any]:  # fmt: skip
    """New bank details for a supplier (also the first ones). They take effect only when a second person confirms them."""
    now = _now(now)
    await _supplier(conn, supplier_id)
    details = pd.bank_details(raw.get("bank") or {})
    reason = (
        pd.clean_text(raw.get("reason"), "reason", 500) or ""
    )  # why the account changes is always recorded
    sealed = await seal(tenant_id, BANK_PURPOSE, {"supplier": supplier_id}, details.as_json())
    fp = fingerprint(pepper, tenant_id, details)
    change_id = await store.insert_bank_change(
        conn, tenant_id, supplier_id, sealed=sealed, masked=details.masked(), fingerprint=fp, country=details.country, reason=reason, by=by, now=now,
    )  # fmt: skip
    if change_id is None:
        raise PayablesError(
            "BANK_CHANGE_OPEN",
            "a bank change for this supplier is already waiting for a second person",
        )
    # an event (it tells the approvers a second person must confirm), so it carries ids only: the masked account stays on the change row
    await _audit(conn, tenant_id, "payables.supplier.bank_change_requested", "supplier", supplier_id, by, {"change_id": change_id},
                 evidence=EvidenceClass.E3, event=True)  # fmt: skip
    return {
        "change_id": change_id,
        "status": "REQUESTED",
        "new_masked": details.masked(),
        "shared_with": await store.bank_shared_count(conn, fp, exclude=supplier_id),
    }


async def decide_bank_change(
    conn: AsyncConnection, tenant_id: str, change_id: str, decision: str, *, by: str, reason: str | None,
    now: datetime | None = None,
) -> dict[str, Any]:  # fmt: skip
    """confirm (a second person; the supplier then carries a hold), reject (a second person) or cancel (whoever asked)."""
    now = _now(now)
    ch = await store.get_bank_change(conn, change_id)
    if ch is None:
        raise PayablesError("BANK_CHANGE_NOT_FOUND", "no such bank change")
    if decision == "cancel":
        if ch["requested_by"] != by:
            raise PayablesError(
                "BANK_CHANGE_NOT_YOURS",
                "only whoever asked for a bank change cancels it; a second person rejects it",
            )
        status = "CANCELLED"
    else:
        why = pd.bank_change_problem(
            person_id=by, requested_by=ch["requested_by"], status=ch["status"]
        )
        if why:
            raise PayablesError(
                why,
                "a second person, not whoever asked, confirms or rejects a bank change"
                if why == "BANK_CHANGE_SAME_PERSON"
                else "this change was already decided",
            )
        if decision not in ("confirm", "reject"):
            raise PayablesError("ARGUMENT_INVALID", "the decision is confirm, reject or cancel")
        status = "CONFIRMED" if decision == "confirm" else "REJECTED"
    if ch["status"] != "REQUESTED":
        raise PayablesError("BANK_CHANGE_NOT_OPEN", "this change was already decided")
    note = pd.clean_text(reason, "reason", 500, required=decision == "reject")
    if not await store.decide_bank_change(
        conn, change_id, status=status, by=by, reason=note, now=now
    ):
        raise PayablesError("BANK_CHANGE_NOT_OPEN", "this change was already decided")
    if status == "CONFIRMED":
        s = await _supplier(conn, ch["supplier_id"])
        policy, _ = await store.load_policy(conn)
        # the sealed details were sealed for this supplier when the change was asked for; they are copied, never opened here
        ok = await store.update_supplier(
            conn, ch["supplier_id"], expected_version=s["version"], now=now, bank_sealed=ch["new_sealed"], bank_masked=ch["new_masked"],
            bank_fingerprint=ch["new_fingerprint"], bank_country=ch["new_country"], bank_confirmed_at=now, bank_hold_until=pd.bank_hold_until(now, policy.bank_hold_hours),
        )  # fmt: skip
        if not ok:
            raise PayablesError("SUPPLIER_CHANGED", "the supplier changed since you read it")
    await _audit(conn, tenant_id, f"payables.supplier.bank_change_{status.lower()}", "supplier", ch["supplier_id"], by, {"change_id": change_id},
                 evidence=EvidenceClass.E3, event=status == "CONFIRMED")  # fmt: skip
    return {"change_id": change_id, "status": status, "supplier_id": ch["supplier_id"]}


async def supplier_detail(conn: AsyncConnection, supplier_id: str) -> dict[str, Any]:
    s = await store.get_supplier(conn, supplier_id, lock=False)
    if s is None:
        raise PayablesError("SUPPLIER_NOT_FOUND", "no such supplier")
    out = supplier_view(s)
    out["bank_shared_with"] = await store.bank_shared_count(
        conn, s["bank_fingerprint"], exclude=supplier_id
    )
    out["bank_changes"] = [
        {k: v for k, v in c.items() if k != "new_fingerprint"}
        for c in await store.bank_changes(conn, supplier_id=supplier_id)
    ]
    out["bills"] = await store.list_bills(conn, supplier_id=supplier_id, limit=50)
    return out
