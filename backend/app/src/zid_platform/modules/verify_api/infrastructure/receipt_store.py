"""Receipt and requirement rows (addendum A02). Tenant rows are scoped by row-level security."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncConnection


async def requirement(conn: AsyncConnection, application_id: str) -> dict[str, Any] | None:
    row = (
        await conn.execute(
            text(
                "SELECT confirm_within_hours, contract_ref, required_since FROM verify.api_receipt_requirement WHERE application_id = :a"
            ),
            {"a": uuid.UUID(application_id)},
        )
    ).first()
    return dict(row._mapping) if row else None


async def set_requirement(
    conn: AsyncConnection,
    *,
    tenant_id: str,
    application_id: str,
    hours: int,
    contract_ref: str,
    set_by: str,
    now: datetime,
) -> bool:
    """False when the application is not this company's. A changed deadline keeps the date the requirement started."""
    result = await conn.execute(
        text(
            "INSERT INTO verify.api_receipt_requirement (application_id, tenant_id, confirm_within_hours, contract_ref, set_by, required_since) "
            "SELECT application_id, tenant_id, :h, :c, :b, :n FROM verify.api_application WHERE application_id = :a AND tenant_id = :t "
            "ON CONFLICT (application_id) DO UPDATE SET confirm_within_hours = EXCLUDED.confirm_within_hours, contract_ref = EXCLUDED.contract_ref, set_by = EXCLUDED.set_by"
        ),
        {
            "a": uuid.UUID(application_id),
            "t": uuid.UUID(tenant_id),
            "h": hours,
            "c": contract_ref,
            "b": uuid.UUID(set_by),
            "n": now,
        },
    )
    return bool(result.rowcount)


async def receipts(
    conn: AsyncConnection, application_id: str, session_id: str
) -> list[dict[str, Any]]:
    rows = await conn.execute(
        text(
            "SELECT applied_revision, outcome, disposition, applied_at, received_at FROM verify.api_application_receipt "
            "WHERE application_id = :a AND session_id = :s ORDER BY received_at, applied_revision"
        ),
        {"a": uuid.UUID(application_id), "s": session_id},
    )
    return [dict(r._mapping) for r in rows]


async def add(
    conn: AsyncConnection,
    *,
    tenant_id: str,
    application_id: str,
    session_id: str,
    revision: int,
    outcome: str,
    disposition: str,
    event_ref: str | None,
    applied_at: datetime,
    now: datetime,
) -> bool:
    """False when the same statement is already held: a repeat changes nothing."""
    result = await conn.execute(
        text(
            "INSERT INTO verify.api_application_receipt (receipt_id, tenant_id, application_id, session_id, applied_revision, outcome, disposition, event_ref, applied_at, received_at) "
            "VALUES (:i, :t, :a, :s, :r, :o, :d, :e, :at, :n) ON CONFLICT (application_id, session_id, applied_revision, outcome, disposition) DO NOTHING"
        ),
        {
            "i": uuid.uuid4(), "t": uuid.UUID(tenant_id), "a": uuid.UUID(application_id), "s": session_id, "r": revision, "o": outcome, "d": disposition,
            "e": uuid.UUID(event_ref) if event_ref else None, "at": applied_at, "n": now,
        },
    )  # fmt: skip
    return bool(result.rowcount)


async def overdue(
    conn: AsyncConnection, tenant_id: str, application_id: str, now: datetime, limit: int = 200
) -> list[dict[str, Any]]:
    """Sessions whose current revision should have been confirmed by now and was not."""
    rows = await conn.execute(
        text(
            "SELECT d.session_id, d.decision_version AS expected_revision, d.completed_at + make_interval(hours => q.confirm_within_hours) AS due_at, q.contract_ref "
            "FROM verify.api_receipt_requirement q "
            "JOIN verify.api_session s ON s.application_id = q.application_id "
            "JOIN LATERAL (SELECT session_id, decision_version, completed_at FROM verify.api_decision WHERE session_id = s.session_id ORDER BY decision_version DESC LIMIT 1) d ON true "
            "WHERE q.application_id = :a AND q.tenant_id = :t AND d.completed_at >= q.required_since AND d.completed_at + make_interval(hours => q.confirm_within_hours) < :n "
            "AND NOT EXISTS (SELECT 1 FROM verify.api_application_receipt r WHERE r.application_id = q.application_id AND r.session_id = d.session_id "
            "AND r.applied_revision = d.decision_version AND r.outcome = 'APPLIED' AND r.disposition = 'ACCEPTED') "
            "ORDER BY due_at LIMIT :l"
        ),
        {"a": uuid.UUID(application_id), "t": uuid.UUID(tenant_id), "n": now, "l": limit},
    )
    return [dict(r._mapping) for r in rows]
