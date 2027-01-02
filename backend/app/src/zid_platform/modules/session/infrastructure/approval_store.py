"""Storage of production approval (authn.oauth_client_approval and _decision; RLS scopes every call but `queue`)."""

from __future__ import annotations

import json
import uuid
from collections.abc import Mapping
from datetime import datetime
from typing import Any

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncConnection


async def load(conn: AsyncConnection, client_id: str) -> Mapping[str, Any] | None:
    row = (
        await conn.execute(
            text(
                "SELECT status, evidence, version, submitted_by, submitted_at, reviewed_by, "
                "decided_at, reason FROM authn.oauth_client_approval WHERE client_id = :c"
            ),
            {"c": client_id},
        )
    ).first()
    return dict(row._mapping) if row else None


async def submit(
    conn: AsyncConnection,
    *,
    tenant_id: str,
    client_id: str,
    evidence: Mapping[str, Any],
    actor: str,
    now: datetime,
) -> int | None:
    """The new version, or None when the app is already waiting or approved."""
    row = (
        await conn.execute(
            text(
                "INSERT INTO authn.oauth_client_approval AS a "
                "(tenant_id, client_id, status, evidence, submitted_by, submitted_at) "
                "VALUES (:t, :c, 'SUBMITTED', CAST(:e AS jsonb), :by, :at) "
                "ON CONFLICT (tenant_id, client_id) DO UPDATE SET status = 'SUBMITTED', "
                "evidence = excluded.evidence, submitted_by = excluded.submitted_by, "
                "submitted_at = excluded.submitted_at, version = a.version + 1, "
                "reviewed_by = NULL, decided_at = NULL, reason = NULL "
                "WHERE a.status = 'REJECTED' RETURNING version"
            ),
            {
                "t": uuid.UUID(tenant_id),
                "c": client_id,
                "e": json.dumps(dict(evidence)),
                "by": uuid.UUID(actor),
                "at": now,
            },
        )
    ).first()
    return int(row.version) if row else None


async def rule(
    conn: AsyncConnection,
    *,
    client_id: str,
    status: str,
    actor: str,
    reason: str | None,
    now: datetime,
) -> bool:
    res = await conn.execute(
        text(
            "UPDATE authn.oauth_client_approval SET status = :s, reviewed_by = :by, decided_at = :at, "
            "reason = :r, version = version + 1 WHERE client_id = :c AND status = 'SUBMITTED'"
        ),
        {"s": status, "by": uuid.UUID(actor), "at": now, "r": reason, "c": client_id},
    )
    return bool(res.rowcount)


async def move_client(conn: AsyncConnection, client_id: str, was: str, becomes: str) -> bool:
    res = await conn.execute(
        text("UPDATE authn.oauth_client SET status = :b WHERE client_id = :c AND status = :w"),
        {"b": becomes, "c": client_id, "w": was},
    )
    return bool(res.rowcount)


async def add_decision(
    conn: AsyncConnection,
    *,
    tenant_id: str,
    client_id: str,
    action: str,
    actor: str,
    reason: str | None,
    evidence: Mapping[str, Any] | None,
    now: datetime,
) -> str:
    decision_id = uuid.uuid4()
    await conn.execute(
        text(
            "INSERT INTO authn.oauth_client_decision "
            "(tenant_id, decision_id, client_id, action, actor_id, reason, evidence, decided_at) "
            "VALUES (:t, :d, :c, :a, :by, :r, CAST(:e AS jsonb), :at)"
        ),
        {
            "t": uuid.UUID(tenant_id),
            "d": decision_id,
            "c": client_id,
            "a": action,
            "by": uuid.UUID(actor),
            "r": reason,
            "e": json.dumps(dict(evidence)) if evidence is not None else None,
            "at": now,
        },
    )
    return str(decision_id)


async def last_decision(
    conn: AsyncConnection, client_id: str, action: str
) -> Mapping[str, Any] | None:
    row = (
        await conn.execute(
            text(
                "SELECT reason, decided_at FROM authn.oauth_client_decision "
                "WHERE client_id = :c AND action = :a ORDER BY decided_at DESC LIMIT 1"
            ),
            {"c": client_id, "a": action},
        )
    ).first()
    return dict(row._mapping) if row else None


async def queue(conn: AsyncConnection, *, limit: int) -> list[dict[str, Any]]:
    await conn.execute(text("SELECT set_config('app.sso_reviewer', 'on', true)"))
    try:
        rows = (
            await conn.execute(
                text(
                    "SELECT client_id, submitted_at FROM authn.oauth_client_approval "
                    "WHERE status = 'SUBMITTED' ORDER BY submitted_at, client_id LIMIT :n"
                ),
                {"n": limit},
            )
        ).all()
    finally:
        await conn.execute(text("SELECT set_config('app.sso_reviewer', '', true)"))
    return [{"client_id": r.client_id, "submitted_at": r.submitted_at.isoformat()} for r in rows]


async def statuses(conn: AsyncConnection) -> dict[str, str]:
    rows = (
        await conn.execute(text("SELECT client_id, status FROM authn.oauth_client_approval"))
    ).all()
    return {r.client_id: r.status for r in rows}
