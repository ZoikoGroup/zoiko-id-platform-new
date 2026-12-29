"""Corrected results and what an operator did about them (CR-211). Every query names the company: the caller's operator scope could see all of them."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncConnection


async def applications(conn: AsyncConnection, tenant_id: str) -> list[dict[str, Any]]:
    rows = await conn.execute(
        text(
            "SELECT a.application_id, a.name, a.environment, q.confirm_within_hours, q.contract_ref "
            "FROM verify.api_application a LEFT JOIN verify.api_receipt_requirement q ON q.application_id = a.application_id "
            "WHERE a.tenant_id = :t ORDER BY a.name, a.environment"
        ),
        {"t": uuid.UUID(tenant_id)},
    )
    return [dict(r._mapping) for r in rows]


# A session needs an operator when its latest decision replaced another, or its agreed confirmation deadline passed, and nobody has closed that revision.
# `approval_withdrawn`: an approval given at or after the last closed revision no longer stands, so what was granted on it wants a look.
_OPEN = """
SELECT s.session_id, s.application_id, a.name AS application_name, s.environment, d.decision_version AS revision, d.outcome, p.outcome AS previous_outcome,
       d.completed_at, q.confirm_within_hours, q.required_since,
       EXISTS (SELECT 1 FROM verify.api_application_receipt r WHERE r.application_id = s.application_id AND r.session_id = s.session_id
               AND r.applied_revision = d.decision_version AND r.outcome = 'APPLIED' AND r.disposition = 'ACCEPTED') AS confirmed,
       d.outcome <> 'verified' AND EXISTS (
           SELECT 1 FROM verify.api_decision e WHERE e.session_id = s.session_id AND e.outcome = 'verified'
           AND e.decision_version >= coalesce((SELECT max(f.revision) FROM verify.correction_followup f WHERE f.tenant_id = s.tenant_id
               AND f.kind = 'VERIFY_API' AND f.reference = s.session_id AND f.closed_at IS NOT NULL), 0)) AS approval_withdrawn
FROM verify.api_session s
JOIN verify.api_application a ON a.application_id = s.application_id
JOIN LATERAL (SELECT decision_version, outcome, supersedes_decision_id, completed_at FROM verify.api_decision
              WHERE session_id = s.session_id ORDER BY decision_version DESC LIMIT 1) d ON true
LEFT JOIN verify.api_decision p ON p.decision_id = d.supersedes_decision_id
LEFT JOIN verify.api_receipt_requirement q ON q.application_id = s.application_id
WHERE s.tenant_id = :t AND (CAST(:sandbox AS boolean) OR s.environment = 'PRODUCTION')
  AND (d.decision_version > 1 OR (d.completed_at >= q.required_since AND d.completed_at + make_interval(hours => q.confirm_within_hours) < :n
       AND NOT EXISTS (SELECT 1 FROM verify.api_application_receipt r WHERE r.application_id = s.application_id AND r.session_id = s.session_id
                       AND r.applied_revision = d.decision_version AND r.outcome = 'APPLIED' AND r.disposition = 'ACCEPTED')))
  AND NOT EXISTS (SELECT 1 FROM verify.correction_followup f WHERE f.tenant_id = s.tenant_id AND f.kind = 'VERIFY_API' AND f.reference = s.session_id
                  AND f.revision = d.decision_version AND f.closed_at IS NOT NULL)
ORDER BY d.completed_at DESC
LIMIT 200
"""


async def open_sessions(
    conn: AsyncConnection, tenant_id: str, now: datetime, *, sandbox: bool
) -> list[dict[str, Any]]:
    rows = await conn.execute(
        text(_OPEN), {"t": uuid.UUID(tenant_id), "n": now, "sandbox": sandbox}
    )
    return [dict(r._mapping) for r in rows]


async def latest_revision(conn: AsyncConnection, tenant_id: str, session_id: str) -> int | None:
    found: int | None = (
        await conn.execute(
            text(
                "SELECT max(decision_version) FROM verify.api_decision WHERE tenant_id = :t AND session_id = :s"
            ),
            {"t": uuid.UUID(tenant_id), "s": session_id},
        )
    ).scalar_one()
    return found


async def manual_open(conn: AsyncConnection, tenant_id: str) -> list[dict[str, Any]]:
    rows = await conn.execute(
        text(
            "SELECT kind, reference, revision, what, opened_at FROM verify.correction_followup "
            "WHERE tenant_id = :t AND closed_at IS NULL ORDER BY opened_at"
        ),
        {"t": uuid.UUID(tenant_id)},
    )
    return [dict(r._mapping) for r in rows]


async def add_manual(
    conn: AsyncConnection,
    *,
    tenant_id: str,
    kind: str,
    reference: str,
    what: str,
    operator: str,
    now: datetime,
) -> int:
    """The next revision of that record: a second correction of the same thing is its own item."""
    revision: int = (
        await conn.execute(
            text(
                "INSERT INTO verify.correction_followup (followup_id, tenant_id, kind, reference, revision, what, opened_by, opened_at) "
                "SELECT :i, :t, :k, :r, coalesce(max(revision), 0) + 1, :w, :o, :n FROM verify.correction_followup "
                "WHERE tenant_id = :t AND kind = :k AND reference = :r RETURNING revision"
            ),
            {
                "i": uuid.uuid4(),
                "t": uuid.UUID(tenant_id),
                "k": kind,
                "r": reference,
                "w": what,
                "o": uuid.UUID(operator),
                "n": now,
            },
        )
    ).scalar_one()
    return revision


async def close_manual(
    conn: AsyncConnection,
    *,
    tenant_id: str,
    kind: str,
    reference: str,
    revision: int,
    operator: str,
    resolution: str,
    now: datetime,
) -> bool:
    result = await conn.execute(
        text(
            "UPDATE verify.correction_followup SET closed_by = :o, closed_at = :n, resolution = :x "
            "WHERE tenant_id = :t AND kind = :k AND reference = :r AND revision = :v AND closed_at IS NULL"
        ),
        {
            "o": uuid.UUID(operator), "n": now, "x": resolution, "t": uuid.UUID(tenant_id), "k": kind, "r": reference, "v": revision,
        },
    )  # fmt: skip
    return bool(result.rowcount)


async def close_detected(
    conn: AsyncConnection,
    *,
    tenant_id: str,
    reference: str,
    revision: int,
    operator: str,
    resolution: str,
    now: datetime,
) -> bool:
    """False when that revision is already closed."""
    result = await conn.execute(
        text(
            "INSERT INTO verify.correction_followup (followup_id, tenant_id, kind, reference, revision, opened_at, closed_by, closed_at, resolution) "
            "VALUES (:i, :t, 'VERIFY_API', :r, :v, :n, :o, :n, :x) ON CONFLICT (tenant_id, kind, reference, revision) DO NOTHING"
        ),
        {
            "i": uuid.uuid4(), "t": uuid.UUID(tenant_id), "r": reference, "v": revision, "o": uuid.UUID(operator), "x": resolution, "n": now,
        },
    )  # fmt: skip
    return bool(result.rowcount)
