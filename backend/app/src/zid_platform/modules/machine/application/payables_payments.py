"""Payment batches (CR-190). Nothing here moves money.

A batch is prepared from approved bills, by a person or by an agent through `payments.prepare`. A different person, who approved none of its
bills, releases it; its bills become SCHEDULED. The release refuses if any supplier's bank details changed since the batch was prepared, are in a
change hold, or the supplier is blocked. The released batch is exported as a bank file (pain.001 or CSV) that the company gives to its own bank,
and marked paid when the company confirms the bank paid it. A batch may be cancelled before it is paid; its bills go back to APPROVED.
"""

from __future__ import annotations

import hashlib
from collections.abc import Awaitable, Callable, Mapping, Sequence
from datetime import UTC, date, datetime
from decimal import Decimal
from typing import Any

from sqlalchemy.ext.asyncio import AsyncConnection

from zid_platform.modules.evidence.ports import EvidenceClass
from zid_platform.modules.machine.application.payables import BANK_PURPOSE, _audit
from zid_platform.modules.machine.domain import payables as pd
from zid_platform.modules.machine.domain import payment_files as pf
from zid_platform.modules.machine.domain.payables import BatchStatus, BillStatus, PayablesError
from zid_platform.modules.machine.infrastructure import payables_store as store

Opener = Callable[[str, str, Mapping[str, str], str], Awaitable[dict[str, object]]]
MAX_BATCH = 500


async def _lines(
    conn: AsyncConnection,
    bill_ids: Sequence[str],
    now: datetime,
    fp_then: Mapping[str, str] | None = None,
) -> tuple[list[pd.BatchLine], list[dict[str, Any]]]:
    approvers = await store.bill_approvers(conn, bill_ids)
    lines: list[pd.BatchLine] = []
    bills: list[dict[str, Any]] = []
    for bid in bill_ids:
        b = await store.get_bill(conn, bid)
        if b is None:
            raise PayablesError("BILL_NOT_FOUND", f"no such bill {bid[:8]}")
        s = (
            await store.get_supplier(conn, b["supplier_id"], lock=False)
            if b["supplier_id"]
            else None
        )
        lines.append(
            pd.BatchLine(
                bill_id=bid, status=b["status"], currency=b["currency"], amount=Decimal(b["amount"]), supplier_id=b["supplier_id"],
                supplier_status=s["status"] if s else None, bank_fingerprint=s["bank_fingerprint"] if s else None,
                bank_fingerprint_at_prepare=(fp_then or {}).get(bid), bank_hold_until=datetime.fromisoformat(s["bank_hold_until"]) if s and s["bank_hold_until"] else None,
                approvers=frozenset(approvers.get(bid, set())),
            )
        )  # fmt: skip
        bills.append(b)
    return lines, bills


def _refuse(problems: list[str]) -> None:
    if problems:
        raise PayablesError("BATCH_NOT_READY", "; ".join(problems))


async def prepare(
    conn: AsyncConnection, tenant_id: str, raw: Mapping[str, Any], *, by: str, by_type: str, action_id: str | None = None, now: datetime | None = None,
) -> dict[str, Any]:  # fmt: skip
    """Named bills, or every approved bill not yet in a batch (optionally one currency, one supplier, due by a date). One currency per batch."""
    now = now or datetime.now(UTC)
    ids = raw.get("bill_ids")
    if ids:
        if not isinstance(ids, list) or len(ids) > MAX_BATCH:
            raise PayablesError("ARGUMENT_INVALID", f"bill_ids is a list of up to {MAX_BATCH} ids")
        bill_ids = sorted({pd.uuid_of(x, "bill_ids", required=True) or "" for x in ids})
    else:
        currency = pd.currency_of(raw["currency"]) if raw.get("currency") else None
        bill_ids = await store.approved_unbatched(
            conn, currency=currency, supplier_id=pd.uuid_of(raw.get("supplier_id"), "supplier_id"), due_by=pd.date_of(raw.get("due_by"), "due_by"), limit=MAX_BATCH,
        )  # fmt: skip
        if currency is None and bill_ids:  # one currency: take the currency of the oldest due bill
            first = await store.get_bill(conn, bill_ids[0], lock=False)
            assert first is not None
            bill_ids = await store.approved_unbatched(
                conn, currency=first["currency"], supplier_id=pd.uuid_of(raw.get("supplier_id"), "supplier_id"), due_by=pd.date_of(raw.get("due_by"), "due_by"),
                limit=MAX_BATCH,
            )  # fmt: skip
    lines, _ = await _lines(conn, bill_ids, now)
    _refuse(pd.batch_problems(lines, now, at_release=False))
    pay_on = pd.date_of(raw.get("pay_on"), "pay_on")
    if pay_on is not None and pay_on < now.date():
        raise PayablesError("ARGUMENT_INVALID", "pay_on is today or later")
    items = [
        {
            "bill_id": x.bill_id,
            "supplier_id": x.supplier_id,
            "amount": x.amount,
            "currency": x.currency,
            "bank_fingerprint": x.bank_fingerprint,
        }
        for x in lines
    ]
    batch_id = await store.insert_batch(
        conn, tenant_id, currency=lines[0].currency, total=pd.money_sum(x.amount for x in lines), items=items, pay_on=pay_on, by=by, by_type=by_type,
        action_id=action_id, now=now,
    )  # fmt: skip
    if batch_id is None:
        raise PayablesError("BILL_IN_BATCH", "a bill is already in another payment batch")
    for x in lines:
        await store.add_bill_event(conn, tenant_id, x.bill_id, event="BATCHED", from_status=x.status, to_status=x.status, actor=by, actor_type=by_type,
                                   action_id=action_id, data={"batch_id": batch_id}, now=now)  # fmt: skip
    await _audit(conn, tenant_id, "payables.batch.prepared", "payment_batch", batch_id, by, {"batch_id": batch_id, "bills": len(lines), "currency": lines[0].currency,
                 "total": str(pd.money_sum(x.amount for x in lines))}, actor_type=by_type, evidence=EvidenceClass.E3, event=True)  # fmt: skip
    return await batch_detail(conn, batch_id)


async def _batch(
    conn: AsyncConnection, batch_id: str, raw: Mapping[str, Any] | None = None
) -> dict[str, Any]:
    b = await store.get_batch(conn, batch_id)
    if b is None:
        raise PayablesError("BATCH_NOT_FOUND", "no such payment batch")
    v = (raw or {}).get("expected_version")
    if v is not None and v != b["version"]:
        raise PayablesError("BATCH_CHANGED", "the batch changed since you read it; read it again")
    return b


async def _bill_moves(conn: AsyncConnection, tenant_id: str, items: Sequence[Mapping[str, Any]], target: BillStatus, *, event: str, by: str, now: datetime,
                      batch_id: str, reason: str | None = None) -> None:  # fmt: skip
    for it in items:
        b = await store.get_bill(conn, it["bill_id"])
        assert b is not None
        pd.check_bill_move(b["status"], target)
        if not await store.move_bill(
            conn, b["bill_id"], expected_version=b["version"], status=target.value, now=now
        ):
            raise PayablesError("BILL_CHANGED", "a bill in the batch changed; read it again")
        await store.add_bill_event(conn, tenant_id, b["bill_id"], event=event, from_status=b["status"], to_status=target.value, actor=by, actor_type="HUMAN",
                                   reason=reason, data={"batch_id": batch_id}, now=now)  # fmt: skip


async def release(
    conn: AsyncConnection, tenant_id: str, batch_id: str, raw: Mapping[str, Any], *, by: str, decision_id: str | None, now: datetime | None = None,
    limit_check: Callable[[Decimal, str], Awaitable[str | None]] | None = None,
) -> dict[str, Any]:  # fmt: skip
    now = now or datetime.now(UTC)
    b = await _batch(conn, batch_id, raw)
    if limit_check is not None and (
        over := await limit_check(Decimal(str(b["total"])), str(b["currency"]))
    ):  # the person's own limit (CR-195)
        raise PayablesError(
            over, "this batch is more than the amount you were given the right to release"
        )
    pd.check_batch_move(b["status"], BatchStatus.RELEASED)
    items = [x for x in await store.batch_items(conn, batch_id) if x["live"]]
    lines, _ = await _lines(
        conn, [x["bill_id"] for x in items], now, {x["bill_id"]: x["fp_then"] for x in items}
    )
    why = pd.release_problem(person_id=by, prepared_by=b["prepared_by"], lines=lines)
    if why:
        raise PayablesError(
            why,
            "whoever prepared a batch, or approved a bill in it, does not release it"
            if why
            else "",
        )
    _refuse(pd.batch_problems(lines, now, at_release=True))
    if not await store.move_batch(
        conn,
        batch_id,
        expected_version=b["version"],
        status=BatchStatus.RELEASED.value,
        released_by=by,
        released_at=now,
        release_decision=decision_id,
    ):
        raise PayablesError("BATCH_CHANGED", "the batch changed since you read it")
    await _bill_moves(
        conn,
        tenant_id,
        items,
        BillStatus.SCHEDULED,
        event="SCHEDULED",
        by=by,
        now=now,
        batch_id=batch_id,
    )
    await _audit(conn, tenant_id, "payables.batch.released", "payment_batch", batch_id, by, {"bills": len(items), "total": b["total"], "currency": b["currency"]},
                 evidence=EvidenceClass.E3, event=True)  # fmt: skip
    return await batch_detail(conn, batch_id)


async def export(
    conn: AsyncConnection, tenant_id: str, batch_id: str, fmt: str, *, by: str, open_: Opener, now: datetime | None = None,
) -> tuple[bytes, str, str]:  # fmt: skip
    """(file, media type, file name). A released or exported batch only; the first export marks it EXPORTED."""
    now = now or datetime.now(UTC)
    b = await _batch(conn, batch_id)
    if b["status"] not in (BatchStatus.RELEASED.value, BatchStatus.EXPORTED.value):
        raise PayablesError("BATCH_NOT_RELEASED", "only a released batch is exported")
    if fmt not in ("PAIN001", "CSV"):
        raise PayablesError("ARGUMENT_INVALID", "the format is PAIN001 or CSV")
    items = [x for x in await store.batch_items(conn, batch_id) if x["live"]]
    lines: list[pf.FileLine] = []
    for x in items:
        sealed = await store.supplier_sealed_bank(conn, x["supplier_id"])
        if not sealed or x["fp_now"] != x["fp_then"]:
            raise PayablesError(
                "SUPPLIER_BANK_CHANGED",
                f"the bank details of {x['supplier_name']} changed after the batch was released; cancel it and prepare a new one",
            )
        acct = await open_(tenant_id, BANK_PURPOSE, {"supplier": x["supplier_id"]}, sealed)
        lines.append(
            pf.FileLine(
                end_to_end_id=x["reference"], amount=Decimal(x["amount"]), currency=x["currency"], creditor_name=str(acct.get("account_name") or x["supplier_name"]),
                account={k: (str(v) if v is not None else None) for k, v in acct.items()}, remittance=f"Invoice {x['reference']}", bill_id=x["bill_id"],
            )
        )  # fmt: skip
    if fmt == "PAIN001":
        _, payer = await store.load_policy(conn)
        if not payer.get("sealed"):
            raise PayablesError(
                "PAYER_NOT_SET", "set the company's paying account in the payables settings first"
            )
        payer_acct = await open_(tenant_id, BANK_PURPOSE, {"owner": "payer"}, str(payer["sealed"]))
        pay_on = date.fromisoformat(b["pay_on"]) if b["pay_on"] else now.date()
        body = pf.pain001(batch_id=batch_id, created_at=now, pay_on=pay_on, payer_name=str(payer.get("name") or "Payer"),
                          payer={k: (str(v) if v is not None else None) for k, v in payer_acct.items()}, lines=lines)  # fmt: skip
        media, name = "application/xml", f"payment-batch-{batch_id[:8]}.xml"
    else:
        body = pf.csv_file(lines)
        media, name = "text/csv", f"payment-batch-{batch_id[:8]}.csv"
    digest = hashlib.sha256(body).hexdigest()
    first_export = b["status"] == BatchStatus.RELEASED.value
    if first_export and not await store.move_batch(
        conn, batch_id, expected_version=b["version"], status=BatchStatus.EXPORTED.value, exported_format=fmt, exported_by=by, exported_at=now, export_sha256=digest,
    ):  # fmt: skip
        raise PayablesError("BATCH_CHANGED", "the batch changed since you read it")
    await _audit(
        conn,
        tenant_id,
        "payables.batch.exported",
        "payment_batch",
        batch_id,
        by,
        {"format": fmt, "sha256": digest},
        evidence=EvidenceClass.E3,
    )
    return body, media, name


async def batch_action(
    conn: AsyncConnection, tenant_id: str, batch_id: str, action: str, raw: Mapping[str, Any], *, by: str, now: datetime | None = None,
) -> dict[str, Any]:  # fmt: skip
    """paid (the company's bank confirmed; a bank reference) or cancel (with a reason; its bills go back to APPROVED)."""
    now = now or datetime.now(UTC)
    b = await _batch(conn, batch_id, raw)
    items = [x for x in await store.batch_items(conn, batch_id) if x["live"]]
    if action == "paid":
        pd.check_batch_move(b["status"], BatchStatus.PAID)
        ref = pd.clean_text(raw.get("bank_reference"), "bank_reference", 80, required=False)
        if not await store.move_batch(
            conn,
            batch_id,
            expected_version=b["version"],
            status=BatchStatus.PAID.value,
            paid_by=by,
            paid_at=now,
            bank_reference=ref,
        ):
            raise PayablesError("BATCH_CHANGED", "the batch changed since you read it")
        await _bill_moves(
            conn, tenant_id, items, BillStatus.PAID, event="PAID", by=by, now=now, batch_id=batch_id
        )
        await _audit(
            conn,
            tenant_id,
            "payables.batch.paid",
            "payment_batch",
            batch_id,
            by,
            {"bills": len(items)},
            evidence=EvidenceClass.E3,
            event=True,
        )
    elif action == "cancel":
        pd.check_batch_move(b["status"], BatchStatus.CANCELLED)
        reason = pd.clean_text(raw.get("reason"), "reason", 500)
        if not await store.move_batch(
            conn,
            batch_id,
            expected_version=b["version"],
            status=BatchStatus.CANCELLED.value,
            cancelled_by=by,
            cancelled_at=now,
            cancel_reason=reason,
        ):
            raise PayablesError("BATCH_CHANGED", "the batch changed since you read it")
        if b["status"] != BatchStatus.DRAFT.value:
            await _bill_moves(
                conn,
                tenant_id,
                items,
                BillStatus.APPROVED,
                event="UNSCHEDULED",
                by=by,
                now=now,
                batch_id=batch_id,
                reason=reason,
            )
        await store.retire_batch_items(conn, batch_id)
        await _audit(
            conn,
            tenant_id,
            "payables.batch.cancelled",
            "payment_batch",
            batch_id,
            by,
            {"from": b["status"]},
            evidence=EvidenceClass.E3,
        )
    else:
        raise PayablesError("ARGUMENT_INVALID", "the action is paid or cancel")
    return await batch_detail(conn, batch_id)


async def batch_detail(conn: AsyncConnection, batch_id: str) -> dict[str, Any]:
    b = await store.get_batch(conn, batch_id, lock=False)
    if b is None:
        raise PayablesError("BATCH_NOT_FOUND", "no such payment batch")
    b["items"] = [
        {
            "bill_id": x["bill_id"], "reference": x["reference"], "supplier_id": x["supplier_id"], "supplier_name": x["supplier_name"], "amount": str(x["amount"]),
            "currency": x["currency"], "bank_masked": x["bank_masked"], "bank_changed": x["fp_now"] != x["fp_then"], "bill_status": x["bill_status"], "live": x["live"],
        }
        for x in await store.batch_items(conn, batch_id)
    ]  # fmt: skip
    return b
