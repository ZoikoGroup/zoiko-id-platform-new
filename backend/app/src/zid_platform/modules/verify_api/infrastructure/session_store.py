"""Verify API sessions, decisions and idempotency keys in PostgreSQL (CR-150). Tenant rows are scoped by row-level security; the hosted page finds its session by the hash of the launch token inside
`store.auth_scope`, exactly as the token endpoint finds a credential."""

from __future__ import annotations

import json
import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncConnection

_SESSION = (
    "session_id, tenant_id, application_id, environment, customer_reference, workflow_id, workflow_version, country, region, purpose_code, locale, return_origin, "
    "metadata, status, launch_expires_at, launch_limit_at, created_at, opened_at, completed_at, expires_at, recheck_of"
)
_SESSION_S = ", ".join(
    "s." + c.strip() for c in _SESSION.split(",")
)  # the same columns, qualified for a join
_DECISION = "decision_id, session_id, decision_version, supersedes_decision_id, outcome, checks, reason_codes, sandbox, policy_version, region, completed_at"


def _row(r: Any) -> dict[str, Any]:
    return dict(r._mapping)


async def insert_session(
    conn: AsyncConnection,
    *,
    session_id: str,
    tenant_id: str,
    application_id: str,
    environment: str,
    clean: dict[str, Any],
    status: str,
    token_hash: bytes,
    launch_expires_at: datetime,
    launch_limit_at: datetime,
    expires_at: datetime,
    recheck_of: str | None = None,
) -> None:
    await conn.execute(
        text(
            "INSERT INTO verify.api_session (session_id, tenant_id, application_id, environment, customer_reference, workflow_id, workflow_version, country, region, "
            "purpose_code, locale, return_origin, metadata, status, launch_token_hash, launch_expires_at, launch_limit_at, expires_at, recheck_of, expected_name) "
            "VALUES (:sid, :t, :a, :env, :ref, :wf, :wv, :c, :r, :p, :l, :o, CAST(:m AS jsonb), :st, :h, :lx, :ll, :x, :rc, :en)"
        ),
        {
            "sid": session_id,
            "t": uuid.UUID(tenant_id),
            "a": uuid.UUID(application_id),
            "env": environment,
            "ref": clean["customer_reference"],
            "wf": clean["workflow_id"],
            "wv": clean["workflow_version"],
            "c": clean["country"],
            "r": clean["region"],
            "p": clean["purpose_code"],
            "l": clean["locale"],
            "o": clean["return_origin"],
            "m": json.dumps(clean["metadata"]),
            "st": status,
            "h": token_hash,
            "lx": launch_expires_at,
            "ll": launch_limit_at,
            "x": expires_at,
            "rc": recheck_of,
            "en": clean.get("expected_name"),
        },
    )


async def get_session(
    conn: AsyncConnection, session_id: str, application_id: str, *, lock: bool = False
) -> dict[str, Any] | None:
    """A session, only if it belongs to this application: another application of the same company never sees it."""
    row = (
        await conn.execute(
            text(
                f"SELECT {_SESSION} FROM verify.api_session WHERE session_id = :s AND application_id = :a"
                + (" FOR UPDATE" if lock else "")
            ),
            {"s": session_id, "a": uuid.UUID(application_id)},
        )
    ).first()
    return _row(row) if row else None


async def list_sessions(
    conn: AsyncConnection,
    application_id: str,
    *,
    status: str | None,
    reference: str | None,
    created_from: datetime | None,
    created_to: datetime | None,
    after: tuple[datetime, str] | None,
    limit: int,
) -> list[dict[str, Any]]:
    """Newest first, paged by a cursor (the last row's time and id) so a page never repeats or skips. Only fixed filters; nothing is searched by name."""
    where = ["application_id = :a"]
    p: dict[str, Any] = {"a": uuid.UUID(application_id), "n": limit}
    if status:
        where.append("status = :st")
        p["st"] = status
    if reference:
        where.append("customer_reference = :ref")
        p["ref"] = reference
    if created_from:
        where.append("created_at >= :cf")
        p["cf"] = created_from
    if created_to:
        where.append("created_at < :ct")
        p["ct"] = created_to
    if after:
        where.append("(created_at, session_id) < (:ac, :asid)")
        p["ac"], p["asid"] = after
    rows = (
        await conn.execute(
            text(
                f"SELECT {_SESSION} FROM verify.api_session WHERE {' AND '.join(where)} ORDER BY created_at DESC, session_id DESC LIMIT :n"
            ),
            p,
        )
    ).all()
    return [_row(r) for r in rows]


async def set_launch(
    conn: AsyncConnection,
    session_id: str,
    token_hash: bytes,
    expires_at: datetime,
    limit_at: datetime,
) -> None:
    await conn.execute(
        text(
            "UPDATE verify.api_session SET launch_token_hash = :h, launch_expires_at = :x, launch_limit_at = :l WHERE session_id = :s"
        ),
        {"s": session_id, "h": token_hash, "x": expires_at, "l": limit_at},
    )


async def move_launch(conn: AsyncConnection, session_id: str, expires_at: datetime) -> None:
    """The same link, working a little longer."""
    await conn.execute(
        text("UPDATE verify.api_session SET launch_expires_at = :x WHERE session_id = :s"),
        {"s": session_id, "x": expires_at},
    )


async def end_launch(conn: AsyncConnection, session_id: str) -> None:
    """The link stops working: a finished or canceled session has nothing left to open."""
    await conn.execute(
        text(
            "UPDATE verify.api_session SET launch_token_hash = NULL, launch_expires_at = NULL, launch_limit_at = NULL, expected_name = NULL WHERE session_id = :s"
        ),
        {"s": session_id},
    )


async def add_refusal(conn: AsyncConnection, session_id: str) -> int:
    """One more refused photograph on this session; returns how many it has had."""
    row = (
        await conn.execute(
            text(
                "UPDATE verify.api_session SET refusals = refusals + 1 WHERE session_id = :s RETURNING refusals"
            ),
            {"s": session_id},
        )
    ).first()
    return int(row[0]) if row else 0


async def risk_inputs(conn: AsyncConnection, session_id: str) -> dict[str, Any]:
    """What the risk summary needs from the session itself: refused photographs so far, other sessions of the same company and application that used the same customer reference, and the seconds since the link was opened."""
    row = (
        await conn.execute(
            text(
                "SELECT s.refusals, "
                "(SELECT count(*) FROM verify.api_session o WHERE o.application_id = s.application_id AND o.customer_reference = s.customer_reference AND o.session_id <> s.session_id) AS others, "
                "EXTRACT(EPOCH FROM (now() - s.opened_at)) AS seconds "
                "FROM verify.api_session s WHERE s.session_id = :s"
            ),
            {"s": session_id},
        )
    ).first()
    if row is None:
        return {"refusals": 0, "others": 0, "seconds": None}
    return {
        "refusals": int(row.refusals),
        "others": int(row.others),
        "seconds": float(row.seconds) if row.seconds is not None else None,
    }


async def shares_risk(conn: AsyncConnection, application_id: str) -> bool:
    """Whether this application chose to receive the risk summary with each decision it fetches."""
    row = (
        await conn.execute(
            text("SELECT share_risk_summary FROM verify.api_application WHERE application_id = :a"),
            {"a": uuid.UUID(str(application_id))},
        )
    ).first()
    return bool(row and row[0])


async def save_risk(
    conn: AsyncConnection,
    *,
    session_id: str,
    decision_id: str,
    tenant_id: str,
    risk: dict[str, Any],
) -> None:
    await conn.execute(
        text(
            "INSERT INTO verify.api_session_risk (session_id, decision_id, tenant_id, rules_version, level, reasons) "
            "VALUES (:s, :d, :t, :v, :l, CAST(:r AS jsonb)) ON CONFLICT (session_id, decision_id) DO NOTHING"
        ),
        {
            "s": session_id,
            "d": decision_id,
            "t": uuid.UUID(tenant_id),
            "v": risk["rules_version"],
            "l": risk["level"],
            "r": json.dumps({"reasons": risk["reasons"], "not_available": risk["not_available"]}),
        },
    )


async def risks_of(conn: AsyncConnection, session_id: str) -> dict[str, dict[str, Any]]:
    """The stored risk summary of each decision of a session, by decision id."""
    rows = (
        await conn.execute(
            text(
                "SELECT decision_id, rules_version, level, reasons FROM verify.api_session_risk WHERE session_id = :s"
            ),
            {"s": session_id},
        )
    ).all()
    return {
        r.decision_id: {
            "rules_version": r.rules_version,
            "level": r.level,
            "reasons": r.reasons["reasons"],
            "not_available": r.reasons["not_available"],
        }
        for r in rows
    }


async def set_status(
    conn: AsyncConnection,
    session_id: str,
    status: str,
    now: datetime,
    *,
    opened: bool = False,
    completed: bool = False,
) -> None:
    await conn.execute(
        text(
            "UPDATE verify.api_session SET status = :st, opened_at = CASE WHEN :o THEN :n ELSE opened_at END, "
            "completed_at = CASE WHEN :c THEN :n ELSE completed_at END WHERE session_id = :s"
        ),
        {"s": session_id, "st": status, "n": now, "o": opened, "c": completed},
    )


async def session_by_launch(conn: AsyncConnection, token_hash: bytes) -> dict[str, Any] | None:
    """Inside `store.auth_scope`: the session a launch link belongs to, with its application's name, by the hash of the link's token."""
    row = (
        await conn.execute(
            text(
                f"SELECT {_SESSION_S}, a.name AS application_name, a.status AS application_status, a.branding AS branding, a.redirect_origins AS application_origins, a.name_check_required AS name_check_required, s.expected_name AS expected_name, EXISTS (SELECT 1 FROM verify.api_logo l WHERE l.application_id = a.application_id AND l.status <> 'REMOVED' AND (l.status = 'APPROVED' OR (a.environment = 'SANDBOX' AND l.status <> 'REJECTED'))) AS has_logo "
                "FROM verify.api_session s JOIN verify.api_application a USING (application_id) WHERE s.launch_token_hash = :h"
            ),
            {"h": token_hash},
        )
    ).first()
    return _row(row) if row else None


async def session_for_capture(
    conn: AsyncConnection, session_id: str, application_id: str
) -> dict[str, Any] | None:
    """A partner's own session with the same joined columns the person's page has (the application's name, branding and name-check setting), so one capture engine serves both. Only this application's sessions."""
    row = (
        await conn.execute(
            text(
                f"SELECT {_SESSION_S}, a.name AS application_name, a.status AS application_status, a.branding AS branding, a.redirect_origins AS application_origins, a.name_check_required AS name_check_required, s.expected_name AS expected_name, EXISTS (SELECT 1 FROM verify.api_logo l WHERE l.application_id = a.application_id AND l.status <> 'REMOVED' AND (l.status = 'APPROVED' OR (a.environment = 'SANDBOX' AND l.status <> 'REJECTED'))) AS has_logo "
                "FROM verify.api_session s JOIN verify.api_application a USING (application_id) WHERE s.session_id = :s AND s.application_id = :a FOR UPDATE OF s"
            ),
            {"s": session_id, "a": uuid.UUID(application_id)},
        )
    ).first()
    return _row(row) if row else None


# ------------------------------------------------------------------------------- decisions


async def latest_decision(conn: AsyncConnection, session_id: str) -> dict[str, Any] | None:
    row = (
        await conn.execute(
            text(
                f"SELECT {_DECISION} FROM verify.api_decision WHERE session_id = :s ORDER BY decision_version DESC LIMIT 1"
            ),
            {"s": session_id},
        )
    ).first()
    return _row(row) if row else None


async def insert_decision(
    conn: AsyncConnection,
    *,
    decision_id: str,
    session_id: str,
    tenant_id: str,
    version: int,
    supersedes: str | None,
    outcome: str,
    checks: list[dict[str, str]],
    reason_codes: list[str],
    sandbox: bool,
    policy_version: str,
    region: str,
    completed_at: datetime,
) -> None:
    await conn.execute(
        text(
            "INSERT INTO verify.api_decision (decision_id, session_id, tenant_id, decision_version, supersedes_decision_id, outcome, checks, reason_codes, sandbox, policy_version, region, completed_at) "
            "VALUES (:d, :s, :t, :v, :sup, :o, CAST(:c AS jsonb), :rc, :sb, :pv, :r, :x)"
        ),
        {
            "d": decision_id,
            "s": session_id,
            "t": uuid.UUID(tenant_id),
            "v": version,
            "sup": supersedes,
            "o": outcome,
            "c": json.dumps(checks),
            "rc": reason_codes,
            "sb": sandbox,
            "pv": policy_version,
            "r": region,
            "x": completed_at,
        },
    )


# ------------------------------------------------------------------------------- idempotency


async def get_idempotency(
    conn: AsyncConnection, application_id: str, key: str
) -> dict[str, Any] | None:
    row = (
        await conn.execute(
            text(
                "SELECT request_hash, session_id, created_at FROM verify.api_idempotency WHERE application_id = :a AND idem_key = :k FOR UPDATE"
            ),
            {"a": uuid.UUID(application_id), "k": key},
        )
    ).first()
    return _row(row) if row else None


async def insert_idempotency(
    conn: AsyncConnection,
    *,
    application_id: str,
    key: str,
    tenant_id: str,
    request_hash: bytes,
    session_id: str,
) -> None:
    await conn.execute(
        text(
            "INSERT INTO verify.api_idempotency (application_id, idem_key, tenant_id, request_hash, session_id) VALUES (:a, :k, :t, :h, :s)"
        ),
        {
            "a": uuid.UUID(application_id),
            "k": key,
            "t": uuid.UUID(tenant_id),
            "h": request_hash,
            "s": session_id,
        },
    )


async def replace_idempotency(
    conn: AsyncConnection, *, application_id: str, key: str, request_hash: bytes, session_id: str
) -> None:
    """A key older than its window starts over: it now stands for this new request."""
    await conn.execute(
        text(
            "UPDATE verify.api_idempotency SET request_hash = :h, session_id = :s, created_at = now() WHERE application_id = :a AND idem_key = :k"
        ),
        {"a": uuid.UUID(application_id), "k": key, "h": request_hash, "s": session_id},
    )


# ------------------------------------------------------------------------------- the company's own view across its applications (a signed-in administrator, row-level security to the company)


async def get_session_any(
    conn: AsyncConnection, session_id: str, *, lock: bool = False
) -> dict[str, Any] | None:
    """A session of this company, whichever application made it."""
    row = (
        await conn.execute(
            text(
                f"SELECT {_SESSION} FROM verify.api_session WHERE session_id = :s"
                + (" FOR UPDATE" if lock else "")
            ),
            {"s": session_id},
        )
    ).first()
    return _row(row) if row else None


async def search_sessions(
    conn: AsyncConnection,
    *,
    application_id: str | None,
    environment: str | None,
    status: str | None,
    reference: str | None,
    after: tuple[datetime, str] | None,
    limit: int,
) -> list[dict[str, Any]]:
    """Newest first across the company's applications, by fixed filters only. The reference is matched exactly, never searched as text."""
    where = ["true"]
    p: dict[str, Any] = {"n": limit}
    if application_id:
        where.append("application_id = :a")
        p["a"] = uuid.UUID(application_id)
    if environment:
        where.append("environment = :env")
        p["env"] = environment
    if status:
        where.append("status = :st")
        p["st"] = status
    if reference:
        where.append("customer_reference = :ref")
        p["ref"] = reference
    if after:
        where.append("(created_at, session_id) < (:ac, :asid)")
        p["ac"], p["asid"] = after
    rows = (
        await conn.execute(
            text(
                f"SELECT {_SESSION} FROM verify.api_session WHERE {' AND '.join(where)} ORDER BY created_at DESC, session_id DESC LIMIT :n"
            ),
            p,
        )
    ).all()
    return [_row(r) for r in rows]


async def latest_outcomes(conn: AsyncConnection, session_ids: list[str]) -> dict[str, str]:
    """The newest decision's outcome for each of these sessions, in one query. A session with no decision yet has no entry."""
    if not session_ids:
        return {}
    rows = (
        await conn.execute(
            text(
                "SELECT DISTINCT ON (session_id) session_id, outcome FROM verify.api_decision WHERE session_id = ANY(:ids) ORDER BY session_id, decision_version DESC"
            ),
            {"ids": session_ids},
        )
    ).all()
    return {str(r.session_id): str(r.outcome) for r in rows}


async def latest_risk_levels(conn: AsyncConnection, session_ids: list[str]) -> dict[str, str]:
    """The risk level of each session's newest decision, in one query. A session without a summary (decided before it existed, or not decided) has no entry."""
    if not session_ids:
        return {}
    rows = (
        await conn.execute(
            text(
                "SELECT DISTINCT ON (r.session_id) r.session_id, r.level FROM verify.api_session_risk r JOIN verify.api_decision d USING (decision_id) "
                "WHERE r.session_id = ANY(:ids) ORDER BY r.session_id, d.decision_version DESC"
            ),
            {"ids": session_ids},
        )
    ).all()
    return {str(r.session_id): str(r.level) for r in rows}


async def list_decisions(conn: AsyncConnection, session_id: str) -> list[dict[str, Any]]:
    """Every decision of a session, oldest first: a later one supersedes an earlier one and the earlier one stays."""
    rows = (
        await conn.execute(
            text(
                f"SELECT {_DECISION} FROM verify.api_decision WHERE session_id = :s ORDER BY decision_version"
            ),
            {"s": session_id},
        )
    ).all()
    return [_row(r) for r in rows]


async def rechecks_of(conn: AsyncConnection, session_id: str) -> list[dict[str, Any]]:
    """The sessions that follow this one as rechecks, oldest first."""
    rows = (
        await conn.execute(
            text(
                "SELECT session_id, status, created_at FROM verify.api_session WHERE recheck_of = :s ORDER BY created_at"
            ),
            {"s": session_id},
        )
    ).all()
    return [_row(r) for r in rows]


async def get_session_by_id(conn: AsyncConnection, session_id: str) -> dict[str, Any] | None:
    """One session of the tenant (RLS) by id, for the console trace: id and status only."""
    row = (
        (
            await conn.execute(
                text("SELECT session_id, status FROM verify.api_session WHERE session_id = :s"),
                {"s": session_id},
            )
        )
        .mappings()
        .first()
    )
    return dict(row) if row else None
