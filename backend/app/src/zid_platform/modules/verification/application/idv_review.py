"""Identity checks an operator looks at after every photo try failed (CR-190).

A person who used all their tries on the face-match route may ask for a review. The last attempt's two photographs (the ID and the selfie) are kept seven days, encrypted in the evidence vault, and the case
joins a queue. One operator opens the photographs with a reason, then approves or rejects. Approval is recorded as the operator's own act; the face score is never changed. This module holds the queue and
the steps around it; the decision itself is the case engine's (`idv_case.approve_review`, `idv_case.reject_case`).
"""

from __future__ import annotations

import uuid
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import datetime
from typing import Any

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncConnection

from zid_platform.modules.evidence.ports import LedgerError
from zid_platform.modules.verification.application import idv_case as svc
from zid_platform.modules.verification.application import idv_media
from zid_platform.modules.verification.domain.idv_policy import MarketRules, PolicyError
from zid_platform.modules.verification.infrastructure import idv_policy_file

QUEUE_LIMIT = 100


def rules_for(state: Any, market: str) -> MarketRules:
    """The market's rules, as the applicant's own endpoints load them (tests hand their own in through app.state)."""
    source = getattr(state, "idv_policies", None)
    try:
        table = source() if callable(source) else idv_policy_file.load()
        rules = table.get(market.upper())
        if (
            rules is None
            and getattr(state, "idv_global_policy_ack", None) == idv_policy_file.GLOBAL_POLICY_ACK
        ):
            g = getattr(state, "idv_global_policy", None)
            rules = g() if callable(g) else idv_policy_file.load_global()
    except PolicyError as e:
        raise svc.CaseError("IDV_POLICY_FILE_INVALID", str(e)) from e
    if rules is None:
        raise svc.CaseError(
            "MARKET_POLICY_NOT_PUBLISHED", "No proofing policy is published for that market."
        )
    return rules


@asynccontextmanager
async def operator_scope(conn: AsyncConnection) -> AsyncIterator[None]:
    """Let the operator plane see every company's queue rows for the enclosed statements only."""
    await conn.execute(text("SELECT set_config('app.idv_review_scope', 'operator', true)"))
    try:
        yield
    finally:
        await conn.execute(text("SELECT set_config('app.idv_review_scope', '', true)"))


async def enqueue(
    conn: AsyncConnection, tenant_id: str, case_id: str, *, now: datetime, retain_until: datetime
) -> None:
    await conn.execute(
        text(
            "INSERT INTO verify.idv_review_queue (case_id, tenant_id, requested_at, status, retain_until) VALUES (:c, :t, :now, 'OPEN', :until) "
            "ON CONFLICT (case_id) DO NOTHING"
        ),
        {"c": uuid.UUID(case_id), "t": uuid.UUID(tenant_id), "now": now, "until": retain_until},
    )  # fmt: skip


async def queue(conn: AsyncConnection, *, status: str = "OPEN") -> list[dict[str, Any]]:
    """The cases waiting (or settled), oldest first, across companies: the case id, when it was asked for and until when the photographs are kept. No name, no photograph."""
    async with operator_scope(conn):
        rows = (
            await conn.execute(
                text(
                    "SELECT case_id, requested_at, status, retain_until, decided_at, decision_code FROM verify.idv_review_queue "
                    "WHERE status = :s ORDER BY requested_at LIMIT :n"
                ),
                {"s": status, "n": QUEUE_LIMIT},
            )
        ).all()
    return [
        {
            "case_id": str(r.case_id), "requested_at": r.requested_at.isoformat(), "status": r.status, "photos_kept_until": r.retain_until.isoformat(),
            "decided_at": r.decided_at.isoformat() if r.decided_at else None, "decision_code": r.decision_code,
        }
        for r in rows
    ]  # fmt: skip


async def locate(conn: AsyncConnection, case_id: str) -> str | None:
    """The company a queued case belongs to, or None when it was never sent for review."""
    async with operator_scope(conn):
        row = (
            await conn.execute(
                text("SELECT tenant_id FROM verify.idv_review_queue WHERE case_id = :c"),
                {"c": uuid.UUID(case_id)},
            )
        ).first()
    return str(row.tenant_id) if row else None


async def detail(conn: AsyncConnection, case_id: str, *, now: datetime) -> dict[str, Any]:
    """Run inside the case's own company. What an operator may read before opening a photograph: the facts of the case and that two photographs exist. Never an image."""
    c = await svc.get(conn, case_id)
    row = (
        await conn.execute(
            text(
                "SELECT status, requested_at, retain_until, decided_at, decision_code FROM verify.idv_review_queue WHERE case_id = :c"
            ),
            {"c": uuid.UUID(case_id)},
        )
    ).first()
    if c is None or row is None:
        raise svc.CaseError("CASE_NOT_FOUND", "There is no such case.")
    return {
        "case_id": c.case_id, "market": c.market, "route": c.route, "decision": c.decision.value, "state": c.state, "reasons": list(c.reasons),
        "attempts": dict(c.attempts), "created_at": c.created_at.isoformat(), "face": c.signals.face.value,
        "review": {
            "status": row.status, "requested_at": row.requested_at.isoformat(), "photos_kept_until": row.retain_until.isoformat(),
            "decided_at": row.decided_at.isoformat() if row.decided_at else None, "decision_code": row.decision_code,
        },
        "photos": {k: await idv_media.describe(conn, case_id, now=now, kind=k) for k in idv_media.REVIEW_KINDS},
        "reject_codes": sorted(svc.REJECT_CODES),
    }  # fmt: skip


async def open_photo(
    conn: AsyncConnection, tenant_id: str, case_id: str, *, kind: str, reviewer: str, reason: str, now: datetime
) -> dict[str, Any]:  # fmt: skip
    if kind not in idv_media.REVIEW_KINDS:
        raise svc.CaseError("CODE_INVALID", "Say which photograph: document or selfie.")
    return await idv_media.open_grant(
        conn, tenant_id, case_id, reviewer=reviewer, reason=reason, now=now, kind=kind
    )


async def read_photo(
    conn: AsyncConnection, tenant_id: str, case_id: str, grant_id: str, *, reviewer: str, now: datetime
) -> dict[str, Any]:  # fmt: skip
    try:
        return await idv_media.read_with_grant(
            conn, tenant_id, case_id, grant_id, reviewer=reviewer, now=now
        )
    except LedgerError as e:
        raise svc.CaseError("MEDIA_EXPIRED", "The photograph is no longer held.") from e


async def _pinned(conn: AsyncConnection, state: Any, case_id: str) -> tuple[svc.Case, MarketRules]:
    c = await svc.get(conn, case_id)
    if c is None:
        raise svc.CaseError("CASE_NOT_FOUND", "There is no such case.")
    rules = rules_for(state, c.market)
    if rules.policy_hash != c.policy_hash:
        raise svc.CaseError(
            "POLICY_CHANGED_SINCE_OPENED",
            "This case was opened under rules that have since changed.",
        )
    return c, rules


async def _settle(
    conn: AsyncConnection, case_id: str, status: str, *, by: str, code: str | None, now: datetime
) -> None:
    await conn.execute(
        text(
            "UPDATE verify.idv_review_queue SET status = :s, decided_at = :now, decided_by = :b, decision_code = :code WHERE case_id = :c AND status = 'OPEN'"
        ),
        {"s": status, "now": now, "b": uuid.UUID(by), "code": code, "c": uuid.UUID(case_id)},
    )


async def approve(
    conn: AsyncConnection, state: Any, case_id: str, *, reviewer: str, now: datetime
) -> dict[str, Any]:
    """Run inside the case's own company. The operator saw both photographs and accepts them: the case closes APPROVED at the reviewed grade, never the automatic one."""
    c, rules = await _pinned(conn, state, case_id)
    out = await svc.approve_review(conn, c.case_id, rules, reviewer=reviewer, now=now)
    await _settle(conn, case_id, "APPROVED", by=reviewer, code=None, now=now)
    return {"case_id": case_id, "decision": out.decision.value, "state": out.state}


async def reject(
    conn: AsyncConnection, state: Any, case_id: str, *, reviewer: str, code: str, now: datetime
) -> dict[str, Any]:
    c, rules = await _pinned(conn, state, case_id)
    if not c.signals.review_requested:
        raise svc.CaseError("REVIEW_NOT_REQUESTED", "This case was not sent for review.")
    out = await svc.reject_case(conn, c.case_id, rules, reviewer=reviewer, code=code, now=now)
    await _settle(conn, case_id, "REJECTED", by=reviewer, code=code, now=now)
    return {"case_id": case_id, "decision": out.decision.value, "state": out.state}
