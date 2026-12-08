"""What went wrong, read from what the Verify API itself recorded (the Command Center's "Why verifications fail" view).

Read-only counts and opaque ids inside the caller's own transaction (row-level security applies): which refusals and errors the API gave, where unfinished sessions stopped, and the reason codes of
decisions. Never a name, a document field or media. The words and the small-group rule belong to the analytics module; this only reads."""

from __future__ import annotations

from datetime import datetime
from typing import Any

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncConnection

ROUTE = "/v1/verify-api/verification-sessions%"
OPEN_STATES = ("ready", "opened", "capture_started", "submitted", "action_required")


async def read(
    conn: AsyncConnection, *, lo: datetime, hi: datetime, environment: str, tz: str = "UTC"
) -> dict[str, Any]:
    args = {"lo": lo, "hi": hi, "env": environment}
    errors = (
        await conn.execute(
            text(
                "SELECT error_code, status, count(*) AS n, count(DISTINCT session_id) AS sessions, max(occurred_at) AS last_at FROM verify.api_request_log "
                "WHERE occurred_at >= :lo AND occurred_at < :hi AND lower(environment) = lower(:env) AND status >= 400 AND error_code IS NOT NULL AND route LIKE :r "
                "GROUP BY error_code, status ORDER BY n DESC"
            ),
            {**args, "r": ROUTE},
        )
    ).mappings().all()  # fmt: skip
    states = (
        await conn.execute(
            text(
                "SELECT status, count(*) AS n FROM verify.api_session WHERE created_at >= :lo AND created_at < :hi AND lower(environment) = lower(:env) GROUP BY status"
            ),
            args,
        )
    ).mappings().all()  # fmt: skip
    outcomes = (
        await conn.execute(
            text(
                "SELECT outcome, count(*) AS n FROM verify.api_decision WHERE completed_at >= :lo AND completed_at < :hi AND sandbox = (lower(:env) <> 'production') GROUP BY outcome"
            ),
            args,
        )
    ).mappings().all()  # fmt: skip
    reasons = (
        await conn.execute(
            text(
                "SELECT outcome, r AS reason, count(*) AS n FROM verify.api_decision d, unnest(d.reason_codes) AS r "
                "WHERE completed_at >= :lo AND completed_at < :hi AND sandbox = (lower(:env) <> 'production') GROUP BY outcome, r ORDER BY n DESC"
            ),
            args,
        )
    ).mappings().all()  # fmt: skip
    stuck = (
        await conn.execute(
            text(
                "SELECT s.session_id, s.status, s.country, s.created_at, s.opened_at, s.expires_at, "
                "(SELECT l.error_code FROM verify.api_request_log l WHERE l.session_id = s.session_id AND l.status >= 400 AND l.error_code IS NOT NULL "
                "   AND l.error_code <> 'DECISION_NOT_AVAILABLE' ORDER BY l.occurred_at DESC LIMIT 1) AS last_error, "
                "(SELECT count(*) FROM verify.api_request_log l WHERE l.session_id = s.session_id AND l.status >= 400 AND l.error_code = 'CAPTURE_REFUSED') AS refusals "
                "FROM verify.api_session s WHERE s.created_at >= :lo AND s.created_at < :hi AND lower(s.environment) = lower(:env) AND s.status = ANY(:open) "
                "ORDER BY s.created_at DESC LIMIT 25"
            ),
            {**args, "open": list(OPEN_STATES)},
        )
    ).mappings().all()  # fmt: skip
    daily = (
        await conn.execute(
            text(
                "SELECT (s.created_at AT TIME ZONE :tz)::date AS day, count(*) AS started, "
                "count(*) FILTER (WHERE d.outcome = 'verified') AS verified, "
                "count(*) FILTER (WHERE d.outcome IS NOT NULL AND d.outcome <> 'verified') AS not_verified, "
                "count(*) FILTER (WHERE d.outcome IS NULL) AS unfinished "
                "FROM verify.api_session s LEFT JOIN LATERAL (SELECT outcome FROM verify.api_decision x WHERE x.session_id = s.session_id ORDER BY decision_version DESC LIMIT 1) d ON true "
                "WHERE s.created_at >= :lo AND s.created_at < :hi AND lower(s.environment) = lower(:env) GROUP BY 1 ORDER BY 1"
            ),
            {**args, "tz": tz},
        )
    ).mappings().all()  # fmt: skip
    attempts = (
        await conn.execute(
            text(
                "SELECT attrs->>'result' AS result, coalesce(attrs->>'reason_code', '') AS reason, count(*) AS n, count(DISTINCT session_ref) AS sessions "
                "FROM metering.va_fact WHERE event_type = 'verification.api.capture_attempt' AND occurred_at >= :lo AND occurred_at < :hi AND environment = lower(:env) "
                "GROUP BY 1, 2 ORDER BY n DESC"
            ),
            args,
        )
    ).mappings().all()  # fmt: skip
    risk = (
        await conn.execute(
            text(
                "SELECT r.level, count(*) AS n FROM verify.api_session_risk r JOIN verify.api_session s USING (session_id) "
                "WHERE r.created_at >= :lo AND r.created_at < :hi AND lower(s.environment) = lower(:env) GROUP BY r.level"
            ),
            args,
        )
    ).mappings().all()  # fmt: skip
    risk_reasons = (
        await conn.execute(
            text(
                "SELECT x->>'code' AS code, x->>'text' AS text, count(*) AS n FROM verify.api_session_risk r JOIN verify.api_session s USING (session_id), jsonb_array_elements(r.reasons->'reasons') x "
                "WHERE r.created_at >= :lo AND r.created_at < :hi AND lower(s.environment) = lower(:env) GROUP BY 1, 2 ORDER BY n DESC LIMIT 8"
            ),
            args,
        )
    ).mappings().all()  # fmt: skip
    return {
        "risk": {r["level"]: int(r["n"]) for r in risk},
        "risk_reasons": [dict(r) for r in risk_reasons],
        "attempts": [dict(r) for r in attempts],
        "daily": [dict(r) for r in daily],
        "errors": [dict(r) for r in errors],
        "states": {r["status"]: int(r["n"]) for r in states},
        "outcomes": {r["outcome"]: int(r["n"]) for r in outcomes},
        "reasons": [dict(r) for r in reasons],
        "stuck": [dict(r) for r in stuck],
    }
