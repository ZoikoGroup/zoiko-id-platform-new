"""The audit agent (CR-208): after a bill or a purchase is approved, the agent reads its audit trail with `evidence.lookup` and fixed rules check
the approval. The verdict is written into the item's history (AUDIT_PASSED or AUDIT_FLAGGED). It changes nothing else and decides nothing."""

from __future__ import annotations

from datetime import datetime
from decimal import Decimal
from typing import Any

from sqlalchemy.ext.asyncio import AsyncConnection

from zid_platform.modules.machine.domain import payables as pd
from zid_platform.modules.machine.domain.payables import PayablesError
from zid_platform.modules.machine.infrastructure import payables_store as store

TARGETS = {"bill": "payable_bill", "order": "purchase_order"}


async def approved_item(conn: AsyncConnection, kind: str, item_id: str) -> dict[str, Any]:
    """The bill or purchase, only once it has been approved."""
    item = await (store.get_bill if kind == "bill" else store.get_order)(conn, item_id, lock=False)
    if item is None:
        raise PayablesError(
            "BILL_NOT_FOUND" if kind == "bill" else "ORDER_NOT_FOUND", "no such item"
        )
    if not item.get("approved_at"):
        raise PayablesError("NOT_APPROVED_YET", "only an approved bill or purchase is checked")
    return item


async def record_verdict(
    conn: AsyncConnection,
    tenant_id: str,
    kind: str,
    item_id: str,
    *,
    records: int,
    agent_id: str,
    action_id: str | None,
    now: datetime,
) -> dict[str, Any]:
    item = await approved_item(conn, kind, item_id)
    events = await (store.bill_events if kind == "bill" else store.order_events)(conn, item_id)
    approval = next((e for e in reversed(events) if e["event"] == "APPROVED"), None)
    by_agent = approval is not None and approval["actor_type"] == "AGENT"
    agent_approval = None
    if approval is not None and by_agent:
        data = dict(approval.get("data") or {})
        data.setdefault("action_id", approval.get("action_id"))
        agent_approval = data
    if kind == "bill":
        approvers = [
            a["approver"] for a in await store.approvals(conn, item_id, item["approval_round"])
        ]
        asked_by, billed, received = str(item["created_by"]), None, None
    else:
        approvers = [str(item["approved_by"])]
        asked_by = str(item["requested_by"])
        received = Decimal(str(item["received_amount"]))
        billed = Decimal(str(await store.billed_against_order(conn, item_id, exclude_bill=None)))
        if received == 0:
            billed = received = None  # nothing received yet: nothing to compare
    reasons = pd.audit_reasons(
        records=records, asked_by=asked_by, approvers=approvers, agent_approval=agent_approval, amount=Decimal(str(item["amount"])),
        billed=billed, received=received,
    )  # fmt: skip
    add = store.add_bill_event if kind == "bill" else store.add_order_event
    await add(
        conn, tenant_id, item_id, event="AUDIT_FLAGGED" if reasons else "AUDIT_PASSED", from_status=item["status"], to_status=item["status"],
        actor=agent_id, actor_type="AGENT", action_id=action_id, reason=" ".join(reasons)[:500] or f"{records} audit records checked.",
        data={"checks": reasons, "records": records}, now=now,
    )  # fmt: skip
    return {"passed": not reasons, "checks": reasons, "records": records}
