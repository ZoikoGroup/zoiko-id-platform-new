"""Production approval of a partner app, and its suspension by Zoiko staff (CR-214 step C6).

A company submits the evidence for one of its apps; a Zoiko reviewer, never the person who submitted it, approves or
rejects it. A reviewer can also suspend an app at once and reinstate it later. Suspension is the client's own status,
which every sign-in and token request already reads. Approval is a record: it does not yet gate sign-in.

Every function runs in the app's own tenant scope, except `queue`.
"""

from __future__ import annotations

from collections.abc import Mapping
from datetime import datetime
from typing import Any

from sqlalchemy.ext.asyncio import AsyncConnection

from zid_platform.modules.session.domain.oauth import OAuthClient
from zid_platform.modules.session.infrastructure import approval_store, oauth_store


class ApprovalError(Exception):
    def __init__(self, code: str, detail: str = "") -> None:
        super().__init__(f"{code}: {detail}" if detail else code)
        self.code = code
        self.detail = detail


async def _partner_app(conn: AsyncConnection, client_id: str) -> OAuthClient:
    """Only an app people sign in to, registered by a company: never our own consoles or a machine client."""
    client = await oauth_store.load_client(conn, client_id)
    if client is None or client.first_party or "authorization_code" not in client.grant_types:
        raise ApprovalError("APP_NOT_FOUND", "There is no such app.")
    return client


async def view(conn: AsyncConnection, client_id: str) -> dict[str, Any]:
    client = await _partner_app(conn, client_id)
    row = await approval_store.load(conn, client_id)
    suspended = (
        await approval_store.last_decision(conn, client_id, "suspend")
        if client.status == "SUSPENDED"
        else None
    )
    return {
        "client_id": client_id,
        "application_status": client.status,
        "approval_status": row["status"] if row else "NOT_SUBMITTED",
        "evidence": row["evidence"] if row else None,
        "submitted_by": str(row["submitted_by"]) if row else None,
        "submitted_at": row["submitted_at"].isoformat() if row else None,
        "review": {
            "reviewer": str(row["reviewed_by"]) if row and row["reviewed_by"] else None,
            "decided_at": row["decided_at"].isoformat() if row and row["decided_at"] else None,
            "reason": row["reason"] if row else None,
        },
        "suspension": (
            {"reason": suspended["reason"], "at": suspended["decided_at"].isoformat()}
            if suspended
            else None
        ),
    }


async def submit(
    conn: AsyncConnection,
    *,
    tenant_id: str,
    client_id: str,
    evidence: Mapping[str, Any],
    actor: str,
    now: datetime,
) -> int:
    """First submission, or again after a rejection. Returns the record's version."""
    client = await _partner_app(conn, client_id)
    if client.status == "RETIRED":
        raise ApprovalError("APP_RETIRED", "A retired app cannot be submitted.")
    version = await approval_store.submit(
        conn,
        tenant_id=tenant_id,
        client_id=client_id,
        evidence=evidence,
        actor=actor,
        now=now,
    )
    if version is None:
        raise ApprovalError(
            "APPROVAL_NOT_SUBMITTABLE", "This app is already waiting for review, or approved."
        )
    await approval_store.add_decision(
        conn,
        tenant_id=tenant_id,
        client_id=client_id,
        action="submit",
        actor=actor,
        reason=None,
        evidence=evidence,
        now=now,
    )
    return version


async def decide(
    conn: AsyncConnection,
    *,
    tenant_id: str,
    client_id: str,
    action: str,
    actor: str,
    reason: str | None,
    now: datetime,
) -> str:
    """A reviewer's approve, reject, suspend or reinstate. Returns the id of the decision's own record."""
    client = await _partner_app(conn, client_id)
    if action == "approve" and client.status == "RETIRED":
        raise ApprovalError("APP_RETIRED", "A retired app cannot be approved.")
    if action in ("reject", "suspend") and not reason:
        raise ApprovalError("REASON_REQUIRED", "Say why.")
    if action in ("approve", "reject"):
        row = await approval_store.load(conn, client_id)
        if row is None or row["status"] != "SUBMITTED":
            raise ApprovalError("APPROVAL_NOT_SUBMITTED", "Nothing is waiting for review.")
        if str(row["submitted_by"]) == actor:
            raise ApprovalError(
                "REVIEWER_IS_SUBMITTER", "The person who submitted an app cannot review it."
            )
        status = "APPROVED" if action == "approve" else "REJECTED"
        if not await approval_store.rule(
            conn, client_id=client_id, status=status, actor=actor, reason=reason, now=now
        ):
            raise ApprovalError("APPROVAL_NOT_SUBMITTED", "Nothing is waiting for review.")
    elif action == "suspend":
        if not await approval_store.move_client(conn, client_id, "ACTIVE", "SUSPENDED"):
            raise ApprovalError("APP_NOT_ACTIVE", "Only an active app can be suspended.")
    elif action == "reinstate":
        # from SUSPENDED only, so a retired app can never come back this way
        if not await approval_store.move_client(conn, client_id, "SUSPENDED", "ACTIVE"):
            raise ApprovalError("APP_NOT_SUSPENDED", "Only a suspended app can be reinstated.")
    else:
        raise ValueError(action)
    return await approval_store.add_decision(
        conn,
        tenant_id=tenant_id,
        client_id=client_id,
        action=action,
        actor=actor,
        reason=reason,
        evidence=None,
        now=now,
    )


async def queue(conn: AsyncConnection, *, limit: int = 50) -> list[dict[str, Any]]:
    """Submissions waiting for a reviewer, across tenants, oldest first: ids and dates only."""
    return await approval_store.queue(conn, limit=limit)


async def statuses(conn: AsyncConnection) -> dict[str, str]:
    """The caller's tenant's approval status per app (apps never submitted are absent)."""
    return await approval_store.statuses(conn)
