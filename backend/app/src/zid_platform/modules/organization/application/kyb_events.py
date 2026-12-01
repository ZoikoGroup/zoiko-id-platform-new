"""The ZID-CP-WF06 KYB+ outbox events (10.3), in one place. Only catalogued event names live here; payloads carry ids, hashes, counts and codes,
never a person's data or a signature."""

from __future__ import annotations

import uuid
from typing import Any

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncConnection
from zid_outbox import emit, next_version

MANDATE_EVENTS = {
    "activated": "authority.mandate.activated",
    "revoked": "authority.mandate.revoked",
}


async def announce_mandate(
    conn: AsyncConnection, tenant_id: str, mandate_id: str, *, state: str, reason: str | None = None
) -> None:
    """authority.mandate.activated / .revoked: the mandate, its terms hash and the root it rests on. Each happens at most once per mandate, so
    the version is fixed (activated 1, revoked 2)."""
    m = (
        await conn.execute(
            text(
                "SELECT terms_hash, authority_document_id FROM org.kyb_mandate WHERE mandate_id = :m"
            ),
            {"m": uuid.UUID(mandate_id)},
        )
    ).one()
    await emit(
        conn, name=MANDATE_EVENTS[state], tenant_id=tenant_id, aggregate_type="kyb_mandate", aggregate_id=mandate_id,
        aggregate_version=1 if state == "activated" else 2,
        data={"mandate_id": mandate_id, "terms_hash": m.terms_hash, "authority_document_id": str(m.authority_document_id) if m.authority_document_id else None,
              **({"reason_code": reason} if reason else {})},
    )  # fmt: skip
    if state == "revoked":  # its credentials fall with it
        from zid_platform.modules.organization.application.authority_credentials import (
            revoke_for_mandate,
        )

        await revoke_for_mandate(conn, tenant_id, mandate_id, reason or "MANDATE_REVOKED")


async def ownership_updated(
    conn: AsyncConnection,
    tenant_id: str,
    *,
    target: str,
    row: Any,
    entities: int,
    links: int,
    basis: str,
) -> None:
    """kyb.ownership.updated: the accepted revision, as counts and hashes only; never the people in it."""
    await emit(
        conn, name="kyb.ownership.updated", tenant_id=tenant_id, aggregate_type="ownership_graph", aggregate_id=f"{tenant_id}:{target}",
        aggregate_version=await next_version(conn, "ownership_graph", f"{tenant_id}:{target}"),  # one aggregate per company and target (a bare target is not unique across companies); the graph's own version is in the payload
        data={"graph_id": str(row["graph_id"]), "version": row["version"], "content_hash": row["content_hash"], "entities": entities, "links": links,
              "threshold_basis": basis},
    )  # fmt: skip


async def claim_finalized(conn: AsyncConnection, tenant_id: str, row: Any) -> None:
    """kyb.claim.finalized: one claim family reached a checked final state (ZID-CP-WF06 07.08 item 5). Never sent for a proposal or a return."""
    await emit(
        conn, name="kyb.claim.finalized", tenant_id=tenant_id, aggregate_type="kyb_claim", aggregate_id=f"{row.case_id}:{row.claim}",
        aggregate_version=int(row.version),
        data={"case_id": str(row.case_id), "claim": row.claim, "state": row.state, "version": row.version, "reason_codes": list(row.reason_codes),
              "policy_version": row.policy_version, "decision_id": str(row.decision_id)},
    )  # fmt: skip


async def credential_status_changed(
    conn: AsyncConnection, tenant_id: str, credential_id: str, status: str, *, version: int
) -> None:
    """authority.credential.status_changed: the credential handle, its status and the trust tier; never its subject (10.3)."""
    await emit(
        conn, name="authority.credential.status_changed", tenant_id=tenant_id, aggregate_type="authority_credential", aggregate_id=credential_id,
        aggregate_version=version, data={"credential_id": credential_id, "status": status, "issuer_trust": "ZOIKO_EVIDENCE_ISSUER"},
    )  # fmt: skip
