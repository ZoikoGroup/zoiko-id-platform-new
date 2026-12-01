"""Zoiko iD Pass status: holder requests and source dependencies (ZID-CP-WF11 05.10, 07 POST /v1/pass/credential-actions, PASS-08).

The issuer alone writes status (05.10 item 1). A holder can ask for a suspension (applied at once: it only ever narrows what the credential can do),
ask for a reissue, or tell us they deleted their local copy; they can never revoke or reinstate, and deleting a local copy is never shown as an
issuer revocation (Invariant D, QA-PASS-035). When the proofing a Pass came from stops standing, the dependency sweep suspends the Pass (05.10
item 5): an invalid source never keeps issuing or presenting. Every change is an event with a reason class and actor; the public status list carries
only the bit (QA-PASS-040).
"""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncConnection

from zid_platform.modules.credential.application import issuer as issuing
from zid_platform.modules.credential.domain.credentials import CredentialError
from zid_platform.modules.verification.ports import pass_source_still_valid

HOLDER_ACTIONS = {
    "REQUEST_SUSPEND": "HOLDER_REQUEST_SUSPEND",
    "REQUEST_REISSUE": "HOLDER_REQUEST_REISSUE",
    "DELETED_LOCALLY": "HOLDER_DELETED_LOCAL",
}
SWEEP_BATCH = 500


async def _event(
    conn: AsyncConnection, tenant_id: str, credential_id: str, kind: str, actor: str, now: datetime
) -> None:
    await conn.execute(
        text(
            "INSERT INTO cred.pass_status_event (event_id, tenant_id, credential_id, kind, actor, created_at) VALUES (:e, :t, :c, :k, :a, :now)"
        ),
        {
            "e": uuid.uuid4(),
            "t": uuid.UUID(tenant_id),
            "c": uuid.UUID(credential_id),
            "k": kind,
            "a": actor[:80],
            "now": now,
        },
    )


async def holder_action(
    conn: AsyncConnection,
    *,
    tenant_id: str,
    principal_id: str,
    credential_id: str,
    action: str,
    now: datetime,
) -> dict[str, Any]:
    row = (await conn.execute(
        text("SELECT status FROM cred.credential_record WHERE credential_id = :c AND subject_principal_id = :s AND pass_schema_id IS NOT NULL"),
        {"c": uuid.UUID(credential_id), "s": uuid.UUID(principal_id)},
    )).first()  # fmt: skip
    if row is None:
        raise CredentialError("CREDENTIAL_NOT_FOUND")
    kind = HOLDER_ACTIONS[action]
    status = row.status
    if action == "REQUEST_SUSPEND" and row.status == "VALID":
        await issuing.change_status(
            conn, tenant_id=tenant_id, credential_id=credential_id, status="SUSPENDED", now=now
        )
        status = "SUSPENDED"
    await _event(conn, tenant_id, credential_id, kind, f"holder:{principal_id}", now)
    notes = {
        "REQUEST_SUSPEND": "Suspended: new presentations are refused once verifiers see the status. What you already shared is not taken back.",
        "REQUEST_REISSUE": "Reissue requested: enroll again from a current verification to get a new credential.",
        "DELETED_LOCALLY": "Your local copy is gone. This is not a revocation: the issuer status is unchanged.",
    }
    return {
        "credential_id": credential_id,
        "action": action,
        "issuer_status": status,
        "recorded_at": now.isoformat(),
        "note": notes[action],
    }


async def dependency_sweep(conn: AsyncConnection, now: datetime) -> dict[str, Any]:
    """Worker job (BYPASSRLS role): suspend every VALID Pass whose source proofing no longer stands."""
    rows = (await conn.execute(
        text("SELECT credential_id, tenant_id, pass_evidence_ref FROM cred.credential_record WHERE pass_schema_id IS NOT NULL AND status = 'VALID' "
             "AND status_list_id IS NOT NULL "
             "ORDER BY issued_at LIMIT :n"), {"n": SWEEP_BATCH},
    )).all()  # fmt: skip
    suspended: list[str] = []
    failed = 0
    for r in rows:
        if await pass_source_still_valid(conn, r.pass_evidence_ref, now):
            continue
        try:
            async with (
                conn.begin_nested()
            ):  # one credential that cannot be changed never stops the rest
                await issuing.change_status(
                    conn,
                    tenant_id=str(r.tenant_id),
                    credential_id=str(r.credential_id),
                    status="SUSPENDED",
                    now=now,
                )
                await _event(
                    conn,
                    str(r.tenant_id),
                    str(r.credential_id),
                    "SOURCE_CHANGED_SUSPEND",
                    "system:pass_dependencies",
                    now,
                )
        except (CredentialError, AssertionError):
            failed += 1
            continue
        suspended.append(str(r.credential_id))
    return {"checked": len(rows), "suspended": len(suspended), "failed": failed}


async def history(
    conn: AsyncConnection, principal_id: str, credential_id: str
) -> list[dict[str, Any]]:
    rows = (await conn.execute(
        text("SELECT e.kind, e.created_at FROM cred.pass_status_event e JOIN cred.credential_record r ON r.credential_id = e.credential_id "
             "WHERE e.credential_id = :c AND r.subject_principal_id = :s ORDER BY e.created_at"),
        {"c": uuid.UUID(credential_id), "s": uuid.UUID(principal_id)},
    )).all()  # fmt: skip
    return [{"kind": r.kind, "at": r.created_at.isoformat()} for r in rows]
