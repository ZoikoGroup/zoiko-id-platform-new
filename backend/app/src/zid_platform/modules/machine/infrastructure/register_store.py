"""Vendor bills and purchase requests (machine_0017). Tenant-scoped by row-level security; the caller's transaction sets the tenant."""

from __future__ import annotations

import uuid
from datetime import datetime
from decimal import Decimal
from typing import Any

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncConnection


def _bill(r: Any) -> dict[str, Any]:
    return {
        "bill_id": str(r.bill_id), "vendor": r.vendor, "reference": r.reference, "amount": str(r.amount), "currency": r.currency, "status": r.status,
        "created_at": r.created_at.isoformat(), "approved_by": str(r.approved_by) if r.approved_by else None,
        "approved_on_behalf_of": str(r.approved_on_behalf_of) if r.approved_on_behalf_of else None,
        "approved_action_id": str(r.approved_action_id) if r.approved_action_id else None, "approved_at": r.approved_at.isoformat() if r.approved_at else None,
    }  # fmt: skip


def _request(r: Any) -> dict[str, Any]:
    return {
        "request_id": str(r.request_id), "vendor": r.vendor, "description": r.description, "amount": str(r.amount), "currency": r.currency, "status": r.status,
        "requested_by": str(r.requested_by), "on_behalf_of": str(r.on_behalf_of) if r.on_behalf_of else None, "mandate_id": str(r.mandate_id) if r.mandate_id else None,
        "action_id": str(r.action_id), "created_at": r.created_at.isoformat(),
    }  # fmt: skip


async def insert_bill(
    conn: AsyncConnection,
    tenant_id: str,
    *,
    vendor: str,
    reference: str,
    amount: Decimal,
    currency: str,
    created_by: str,
) -> dict[str, Any] | None:
    """None when this vendor already has a bill with this reference."""
    row = (
        await conn.execute(
            text(
                "INSERT INTO agent.payable_bill (bill_id, tenant_id, vendor, reference, amount, currency, created_by) "
                "VALUES (:b, :t, :v, :r, :a, :c, :u) ON CONFLICT (tenant_id, vendor, reference) DO NOTHING "
                "RETURNING bill_id, vendor, reference, amount, currency, status, created_at, approved_by, approved_on_behalf_of, approved_action_id, approved_at"
            ),
            {
                "b": uuid.uuid4(),
                "t": uuid.UUID(tenant_id),
                "v": vendor,
                "r": reference,
                "a": amount,
                "c": currency,
                "u": uuid.UUID(created_by),
            },
        )
    ).first()
    return _bill(row) if row else None


_BILL = "bill_id, vendor, reference, amount, currency, status, created_at, approved_by, approved_on_behalf_of, approved_action_id, approved_at"


async def list_bills(conn: AsyncConnection, *, limit: int = 100) -> list[dict[str, Any]]:
    rows = await conn.execute(
        text(f"SELECT {_BILL} FROM agent.payable_bill ORDER BY created_at DESC LIMIT :n"),
        {"n": limit},
    )
    return [_bill(r) for r in rows]


async def get_bill(conn: AsyncConnection, bill_id: str) -> dict[str, Any] | None:
    row = (
        await conn.execute(
            text(f"SELECT {_BILL} FROM agent.payable_bill WHERE bill_id = :b FOR UPDATE"),
            {"b": uuid.UUID(bill_id)},
        )
    ).first()
    return _bill(row) if row else None


async def approve_bill(
    conn: AsyncConnection,
    bill_id: str,
    *,
    agent_id: str,
    on_behalf_of: str | None,
    action_id: str,
    now: datetime,
) -> bool:
    """Only a PENDING bill moves, once: a second approval changes nothing and says so."""
    done = await conn.execute(
        text(
            "UPDATE agent.payable_bill SET status = 'APPROVED', approved_by = :a, approved_on_behalf_of = :o, approved_action_id = :x, approved_at = :n "
            "WHERE bill_id = :b AND status = 'PENDING'"
        ),
        {
            "a": uuid.UUID(agent_id),
            "o": uuid.UUID(on_behalf_of) if on_behalf_of else None,
            "x": uuid.UUID(action_id),
            "n": now,
            "b": uuid.UUID(bill_id),
        },
    )
    return bool(done.rowcount)


async def insert_request(
    conn: AsyncConnection, tenant_id: str, *, vendor: str, description: str, amount: Decimal, currency: str, agent_id: str, on_behalf_of: str | None,
    mandate_id: str | None, action_id: str,
) -> dict[str, Any] | None:  # fmt: skip
    """None when this action already made a request (the same grant cannot make two)."""
    row = (
        await conn.execute(
            text(
                "INSERT INTO agent.purchase_request (request_id, tenant_id, vendor, description, amount, currency, requested_by, on_behalf_of, mandate_id, action_id) "
                "VALUES (:r, :t, :v, :d, :a, :c, :u, :o, :m, :x) ON CONFLICT (action_id) DO NOTHING "
                "RETURNING request_id, vendor, description, amount, currency, status, requested_by, on_behalf_of, mandate_id, action_id, created_at"
            ),
            {
                "r": uuid.uuid4(), "t": uuid.UUID(tenant_id), "v": vendor, "d": description, "a": amount, "c": currency, "u": uuid.UUID(agent_id),
                "o": uuid.UUID(on_behalf_of) if on_behalf_of else None, "m": uuid.UUID(mandate_id) if mandate_id else None, "x": uuid.UUID(action_id),
            },
        )
    ).first()  # fmt: skip
    return _request(row) if row else None


async def list_requests(conn: AsyncConnection, *, limit: int = 100) -> list[dict[str, Any]]:
    rows = await conn.execute(
        text(
            "SELECT request_id, vendor, description, amount, currency, status, requested_by, on_behalf_of, mandate_id, action_id, created_at "
            "FROM agent.purchase_request ORDER BY created_at DESC LIMIT :n"
        ),
        {"n": limit},
    )
    return [_request(r) for r in rows]


async def insert_run(
    conn: AsyncConnection,
    tenant_id: str,
    *,
    agent_id: str,
    tool_id: str,
    action_id: str,
    started_by: str,
    outcome: str,
) -> str:
    run_id = uuid.uuid4()
    await conn.execute(
        text(
            "INSERT INTO agent.tool_run (run_id, tenant_id, agent_id, tool_id, action_id, started_by, outcome) VALUES (:r, :t, :a, :tool, :x, :p, :o)"
        ),
        {
            "r": run_id,
            "t": uuid.UUID(tenant_id),
            "a": uuid.UUID(agent_id),
            "tool": tool_id,
            "x": uuid.UUID(action_id),
            "p": uuid.UUID(started_by),
            "o": outcome,
        },
    )
    return str(run_id)


async def list_runs(conn: AsyncConnection, *, limit: int = 50) -> list[dict[str, Any]]:
    rows = await conn.execute(
        text(
            "SELECT run_id, agent_id, tool_id, action_id, started_by, outcome, created_at FROM agent.tool_run ORDER BY created_at DESC LIMIT :n"
        ),
        {"n": limit},
    )
    return [
        {
            "run_id": str(r.run_id),
            "agent_id": str(r.agent_id),
            "tool_id": r.tool_id,
            "action_id": str(r.action_id),
            "started_by": str(r.started_by),
            "outcome": r.outcome,
            "created_at": r.created_at.isoformat(),
        }
        for r in rows
    ]
