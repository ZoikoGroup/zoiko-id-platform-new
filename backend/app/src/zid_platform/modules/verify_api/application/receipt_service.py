"""A customer's server confirms which decision revision it applied (addendum A02). Runs in the caller's transaction.

The session is loaded for the caller's own application and environment and locked, so another recipient's receipt cannot reach it and two receipts for one session are judged in turn.
"""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Any

from sqlalchemy.ext.asyncio import AsyncConnection

from zid_platform.modules.verify_api.application import sessions_service
from zid_platform.modules.verify_api.domain import application_receipts as rules
from zid_platform.modules.verify_api.domain.model import PartnerError
from zid_platform.modules.verify_api.infrastructure import receipt_store as db
from zid_platform.modules.verify_api.infrastructure import session_store
from zid_platform.modules.webhook.ports import delivered_event


def _held(rows: list[dict[str, Any]]) -> list[rules.Receipt]:
    return [rules.Receipt(r["applied_revision"], r["outcome"], r["disposition"]) for r in rows]


async def _current(conn: AsyncConnection, session_id: str) -> dict[str, Any]:
    decision = await session_store.latest_decision(conn, session_id)
    if decision is None:
        raise PartnerError("DECISION_NOT_AVAILABLE", "This session has no decision to apply yet.")
    return decision


async def _view(
    conn: AsyncConnection,
    application_id: str,
    session_id: str,
    decision: dict[str, Any],
    now: datetime,
) -> dict[str, Any]:
    need = await db.requirement(conn, application_id)
    held = _held(await db.receipts(conn, application_id, session_id))
    current = int(decision["decision_version"])
    due = rules.due_at(
        decision["completed_at"],
        need["confirm_within_hours"] if need else None,
        need["required_since"] if need else None,
    )
    return {
        "session_id": session_id,
        "expected_revision": current,
        "confirmed_revision": rules.confirmed_revision(held),
        "application_state": rules.state(current, held, due=due, now=now),
        "confirmation_required": due is not None,
        "due_at": due.isoformat() if due else None,
        "evidence": "PARTNER_ASSERTION",  # what the customer says about its own system; the platform did not observe it
    }


async def status(
    conn: AsyncConnection, caller: Any, session_id: str, now: datetime | None = None
) -> dict[str, Any]:
    now = now or datetime.now(UTC)
    caller.require("decisions:read")
    await sessions_service.load_own(conn, caller, session_id, now)
    return await _view(
        conn, caller.application_id, session_id, await _current(conn, session_id), now
    )


async def record(
    conn: AsyncConnection,
    caller: Any,
    session_id: str,
    *,
    revision: int,
    outcome: str,
    applied_at: datetime,
    event_ref: str | None,
    now: datetime | None = None,
) -> dict[str, Any]:
    now = now or datetime.now(UTC)
    caller.require("decisions:read")
    row = await sessions_service.load_own(conn, caller, session_id, now)
    decision = await _current(conn, session_id)
    held = _held(await db.receipts(conn, caller.application_id, session_id))
    known = event_ref is None or await delivered_event(conn, event_ref)
    disposition = rules.disposition(
        int(decision["decision_version"]), held, revision, outcome, event_known=bool(known)
    )
    await db.add(
        conn, tenant_id=str(row["tenant_id"]), application_id=caller.application_id, session_id=session_id, revision=revision,
        outcome=outcome, disposition=disposition, event_ref=event_ref, applied_at=applied_at, now=now,
    )  # fmt: skip
    return {
        **await _view(conn, caller.application_id, session_id, decision, now),
        "disposition": disposition,
    }


async def require(
    conn: AsyncConnection,
    *,
    tenant_id: str,
    application_id: str,
    hours: int,
    contract_ref: str,
    set_by: str,
) -> dict[str, Any]:
    """An operator records that this application's company agreed to confirm use. Applies to decisions made from now on."""
    if not await db.set_requirement(
        conn,
        tenant_id=tenant_id,
        application_id=application_id,
        hours=hours,
        contract_ref=contract_ref,
        set_by=set_by,
        now=datetime.now(UTC),
    ):
        raise PartnerError("NOT_FOUND", "That company has no such application.")
    need = await db.requirement(conn, application_id)
    assert need is not None
    return {
        "application_id": application_id,
        "confirm_within_hours": need["confirm_within_hours"],
        "contract_ref": need["contract_ref"],
        "required_since": need["required_since"].isoformat(),
    }


async def overdue(conn: AsyncConnection, tenant_id: str, application_id: str) -> dict[str, Any]:
    rows = await db.overdue(conn, tenant_id, application_id, datetime.now(UTC))
    return {"items": [{**r, "due_at": r["due_at"].isoformat()} for r in rows]}
