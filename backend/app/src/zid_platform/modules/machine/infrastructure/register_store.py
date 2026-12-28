"""Purchase requests an agent recorded and tool runs (machine_0017, machine_0018; bills live in payables_store since CR-190). Tenant-scoped by row-level security; the caller's transaction sets the tenant."""

from __future__ import annotations

import uuid
from decimal import Decimal
from typing import Any

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncConnection


def _request(r: Any) -> dict[str, Any]:
    return {
        "request_id": str(r.request_id), "vendor": r.vendor, "description": r.description, "amount": str(r.amount), "currency": r.currency, "status": r.status,
        "requested_by": str(r.requested_by), "on_behalf_of": str(r.on_behalf_of) if r.on_behalf_of else None, "mandate_id": str(r.mandate_id) if r.mandate_id else None,
        "action_id": str(r.action_id), "created_at": r.created_at.isoformat(),
    }  # fmt: skip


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
            "SELECT r.run_id, r.agent_id, r.tool_id, r.action_id, r.started_by, r.outcome, r.created_at, a.downstream_ref "
            "FROM agent.tool_run r JOIN agent.tool_action a USING (action_id) ORDER BY r.created_at DESC LIMIT :n"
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
            "result": r.downstream_ref,  # "bill:<id>", "request:<id>", SENT_TO_PEOPLE or why it was not done
            "created_at": r.created_at.isoformat(),
        }
        for r in rows
    ]
