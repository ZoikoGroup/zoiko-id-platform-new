"""Purchase orders (CR-190): a purchase request (from an agent through `purchases.create`, or a person) is approved by a person who did not ask
for it, ordered (it gets a PO number), received (in parts, never more than ordered plus the tolerance) and closed or cancelled. Bills name the
order and are matched to what was received. Nothing here moves money.
"""

from __future__ import annotations

from collections.abc import Mapping
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from typing import Any

from sqlalchemy.ext.asyncio import AsyncConnection

from zid_platform.modules.evidence.ports import EvidenceClass
from zid_platform.modules.machine.application.payables import LIMIT_DETAIL, LimitCheck, _audit
from zid_platform.modules.machine.domain import payables as pd
from zid_platform.modules.machine.domain.payables import OrderStatus, PayablesError
from zid_platform.modules.machine.infrastructure import payables_store as store


async def _order(
    conn: AsyncConnection, request_id: str, raw: Mapping[str, Any] | None = None
) -> dict[str, Any]:
    o = await store.get_order(conn, request_id)
    if o is None:
        raise PayablesError("ORDER_NOT_FOUND", "no such purchase order")
    v = (raw or {}).get("expected_version")
    if v is not None and v != o["version"]:
        raise PayablesError("ORDER_CHANGED", "the order changed since you read it; read it again")
    return o


async def _move(
    conn: AsyncConnection, tenant_id: str, o: Mapping[str, Any], target: OrderStatus, *, event: str, by: str, now: datetime, reason: str | None = None,
    data: Mapping[str, Any] | None = None, actor_type: str = "HUMAN", **fields: Any,
) -> None:  # fmt: skip
    pd.check_order_move(o["status"], target)
    if not await store.move_order(
        conn, o["request_id"], expected_version=o["version"], status=target.value, now=now, **fields
    ):
        raise PayablesError("ORDER_CHANGED", "the order changed since you read it")
    await store.add_order_event(
        conn, tenant_id, o["request_id"], event=event, from_status=o["status"], to_status=target.value, actor=by, actor_type=actor_type, reason=reason, data=data, now=now,
    )  # fmt: skip


async def add_order(
    conn: AsyncConnection,
    tenant_id: str,
    raw: Mapping[str, Any],
    *,
    by: str,
    now: datetime | None = None,
) -> dict[str, Any]:
    """A person raises a purchase request. Another person approves it."""
    now = now or datetime.now(UTC)
    supplier_id = pd.uuid_of(raw.get("supplier_id"), "supplier_id")
    vendor = pd.clean_text(raw.get("vendor"), "vendor", 160, required=supplier_id is None)
    if supplier_id:
        s = await store.get_supplier(conn, supplier_id, lock=False)
        if s is None:
            raise PayablesError("SUPPLIER_NOT_FOUND", "no such supplier")
        vendor = s["name"]
    elif vendor:
        s = await store.find_supplier_by_name(conn, vendor)
        supplier_id = s["supplier_id"] if s else None
    o = await store.insert_order_by_person(
        conn, tenant_id, vendor=vendor or "", description=pd.clean_text(raw.get("description"), "description", 500) or "", amount=pd.amount_of(raw.get("amount")),
        currency=pd.currency_of(raw.get("currency")), supplier_id=supplier_id, by=by, now=now,
    )  # fmt: skip
    await store.add_order_event(
        conn,
        tenant_id,
        o["request_id"],
        event="REQUESTED",
        from_status=None,
        to_status="REQUESTED",
        actor=by,
        actor_type="HUMAN",
        now=now,
    )
    await _audit(
        conn,
        tenant_id,
        "payables.order.requested",
        "purchase_order",
        o["request_id"],
        by,
        {"amount": o["amount"], "currency": o["currency"]},
    )
    return o


async def order_action(
    conn: AsyncConnection, tenant_id: str, request_id: str, action: str, raw: Mapping[str, Any], *, by: str, decision_id: str | None,
    now: datetime | None = None, limit_check: LimitCheck | None = None,
) -> dict[str, Any]:  # fmt: skip
    """approve / reject (a person who did not ask for it), order (gets a PO number), receive (an amount), close, cancel."""
    now = now or datetime.now(UTC)
    o = await _order(conn, request_id, raw)
    reason = pd.clean_text(
        raw.get("reason"), "reason", 500, required=action in ("reject", "cancel")
    )
    if action in ("approve", "reject"):
        if o["requested_by"] == by:
            raise PayablesError(
                "APPROVER_REQUESTED_ORDER", "whoever asked for a purchase does not approve it"
            )
        if action == "approve":
            if limit_check is not None and (
                over := await limit_check(Decimal(str(o["amount"])), str(o["currency"]))
            ):  # the person's own limit (CR-195)
                raise PayablesError(over, LIMIT_DETAIL.get(over, ""))
            await _move(conn, tenant_id, o, OrderStatus.APPROVED, event="APPROVED", by=by, now=now, reason=reason, data={"decision_id": decision_id},
                        approved_by=by, approved_at=now, decided_reason=reason)  # fmt: skip
        else:
            await _move(
                conn,
                tenant_id,
                o,
                OrderStatus.REJECTED,
                event="REJECTED",
                by=by,
                now=now,
                reason=reason,
                decided_reason=reason,
            )
    elif action == "order":
        number = pd.clean_text(
            raw.get("po_number"), "po_number", 40, required=False
        ) or await store.next_po_number(conn, now)
        try:
            await _move(
                conn,
                tenant_id,
                o,
                OrderStatus.ORDERED,
                event="ORDERED",
                by=by,
                now=now,
                data={"po_number": number},
                po_number=number,
                ordered_at=now,
            )
        except Exception as e:
            if "purchase_request_po_number" in str(e):
                raise PayablesError(
                    "PO_NUMBER_EXISTS", "another order already has this number"
                ) from e
            raise
    elif action == "receive":
        if o["status"] not in (OrderStatus.ORDERED.value, OrderStatus.PARTLY_RECEIVED.value):
            raise PayablesError("ORDER_STATE_INVALID", "only an ordered purchase is received")
        more = pd.amount_of(raw.get("amount"), "amount")
        policy, _ = await store.load_policy(conn)
        total, target = pd.receive(
            Decimal(o["amount"]), Decimal(o["received_amount"]), more, policy.match_tolerance_pct
        )
        await _move(
            conn,
            tenant_id,
            o,
            target,
            event="RECEIVED",
            by=by,
            now=now,
            reason=reason,
            data={"amount": str(more), "total": str(total)},
            received_amount=total,
        )
    elif action == "close":
        await _move(
            conn,
            tenant_id,
            o,
            OrderStatus.CLOSED,
            event="CLOSED",
            by=by,
            now=now,
            reason=reason,
            closed_at=now,
        )
    elif action == "cancel":
        await _move(
            conn,
            tenant_id,
            o,
            OrderStatus.CANCELLED,
            event="CANCELLED",
            by=by,
            now=now,
            reason=reason,
            closed_at=now,
        )
    else:
        raise PayablesError(
            "ARGUMENT_INVALID", "the action is approve, reject, order, receive, close or cancel"
        )
    await _audit(conn, tenant_id, f"payables.order.{action}", "purchase_order", request_id, by, {"from": o["status"]},
                 evidence=EvidenceClass.E3 if action == "approve" else EvidenceClass.E2)  # fmt: skip
    return await order_detail(conn, request_id)


async def order_detail(conn: AsyncConnection, request_id: str) -> dict[str, Any]:
    o = await store.get_order(conn, request_id, lock=False)
    if o is None:
        raise PayablesError("ORDER_NOT_FOUND", "no such purchase order")
    o["history"] = await store.order_events(conn, request_id)
    o["billed"] = str(await store.billed_against_order(conn, request_id, exclude_bill=None))
    return o


async def agent_requested(
    conn: AsyncConnection,
    tenant_id: str,
    made: Mapping[str, Any],
    *,
    agent_id: str,
    action_id: str,
    now: datetime,
) -> None:
    """After `purchases.create`: link the supplier by name and start the order's history."""
    s = await store.find_supplier_by_name(conn, made["vendor"])
    if s:
        await store.set_order_supplier(conn, made["request_id"], s["supplier_id"])
    await store.add_order_event(
        conn, tenant_id, made["request_id"], event="REQUESTED", from_status=None, to_status="REQUESTED", actor=agent_id, actor_type="AGENT", action_id=action_id, now=now,
    )  # fmt: skip


# ---------------------------------------------------------------- the purchase agent (purchases.approve, CR-208)


async def order_value(conn: AsyncConnection, request_id: str) -> tuple[str, str] | None:
    """(amount, currency) the agent's mandate must hold to approve this request; None for no such request."""
    o = await store.get_order(conn, request_id, lock=False)
    return (str(o["amount"]), str(o["currency"])) if o else None


async def agent_decides(
    conn: AsyncConnection, tenant_id: str, request_id: str, *, agent_id: str, on_behalf_of: str | None, action: Mapping[str, Any],
    held: Mapping[str, Any] | None, now: datetime,
) -> tuple[str, str, dict[str, Any]]:  # fmt: skip
    """What `purchases.approve` does once the gateway allowed the call. Inside the company's purchase limit with every check passing it approves;
    otherwise the request stays REQUESTED, with the reasons, for a person other than the one who asked."""
    o = await store.get_order(conn, request_id)
    if o is None:
        return "FAILED", "ORDER_NOT_FOUND", {"error": "ORDER_NOT_FOUND"}
    if o["status"] != OrderStatus.REQUESTED.value:
        return "FAILED", "ORDER_NOT_WAITING", {"error": "ORDER_NOT_WAITING", "status": o["status"]}
    policy, _ = await store.load_policy(conn)
    amount, currency = Decimal(str(o["amount"])), str(o["currency"])
    supplier = (
        await store.get_supplier(conn, o["supplier_id"], lock=False) if o["supplier_id"] else None
    )
    repeated = supplier is not None and await store.order_repeated(
        conn, request_id=request_id, supplier_id=o["supplier_id"], amount=amount, currency=currency,
        since=now - timedelta(days=policy.duplicate_window_days),
    )  # fmt: skip
    covered = bool(
        action.get("mandate_id")
        and held is not None
        and str(held.get("status")) == "RESERVED"
        and held.get("currency") == currency
        and Decimal(str(held.get("requested_value"))) == amount
    )
    reasons = pd.purchase_agent_reasons(
        amount=amount, currency=currency, supplier_status=supplier["status"] if supplier else None, repeated=repeated, held=covered, policy=policy,
    )  # fmt: skip
    action_id = str(action["action_id"])
    data = {
        "amount": str(amount),
        "currency": currency,
        "agent_limit": str(policy.purchase_limit),
        "on_behalf_of": on_behalf_of,
    }
    if reasons:
        await store.add_order_event(
            conn, tenant_id, request_id, event="SENT_TO_PEOPLE", from_status=o["status"], to_status=o["status"], actor=agent_id, actor_type="AGENT",
            action_id=action_id, reason=" ".join(reasons)[:500], data={**data, "checks": reasons}, now=now,
        )  # fmt: skip
        await _audit(
            conn,
            tenant_id,
            "payables.order.sent_to_people",
            "purchase_order",
            request_id,
            agent_id,
            {**data, "checks": reasons},
            actor_type="AGENT",
        )
        return (
            "FAILED",
            "SENT_TO_PEOPLE",
            {
                "request_id": request_id,
                "status": o["status"],
                "sent_to_people": True,
                "checks": reasons,
            },
        )
    note = f"The agent approved it: every check passed and {amount} {currency} is inside the agent's limit of {policy.purchase_limit} {currency}."
    await _move(
        conn, tenant_id, o, OrderStatus.APPROVED, event="APPROVED", by=agent_id, actor_type="AGENT", now=now, reason=note,
        data={**data, "action_id": action_id}, approved_by=agent_id, approved_at=now, decided_reason=note,
    )  # fmt: skip
    await _audit(
        conn, tenant_id, "payables.order.approve", "purchase_order", request_id, agent_id, {**data, "by_agent": True, "action_id": action_id},
        actor_type="AGENT", evidence=EvidenceClass.E3,
    )  # fmt: skip
    return "EXECUTED", f"request:{request_id}", {"request_id": request_id, "status": "APPROVED"}
