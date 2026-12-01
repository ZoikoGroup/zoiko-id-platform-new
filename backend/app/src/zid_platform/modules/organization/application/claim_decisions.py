"""Per-claim maker/checker decisions (ZID-CP-WF06 07.08, KYB+09).

Existence, ownership/control, person identity and authority are decided separately, never all at once from one case action (item 1). A maker
proposes one claim's state with reason codes, a rationale, its evidence and the policy version; a different person finalizes or returns it (item 2).
Finalizing is a compare-and-swap: the claim's version must still be the one the proposal built on, and no evidence for the case may have arrived
since the proposal was made (QA-27), so a stale sign-off never lands (item 4). Only a finalized decision emits kyb.claim.finalized (item 5).
"""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncConnection

from zid_platform.modules.organization.domain.kyb_mandate import MandateError

STATES = {  # section 05
    "LEGAL_EXISTENCE": ("UNVERIFIED", "DOCS_REVIEWED", "REGISTRY_MATCHED", "CONFLICT", "STALE"),
    "OWNERSHIP_CONTROL": ("UNRESOLVED", "PARTIAL", "RECONCILED", "DISPUTED", "STALE"),
    "PERSON_IDENTITY": ("UNVERIFIED", "VERIFIED_AT_LEVEL", "EXPIRED", "WITHDRAWN"),
    "AUTHORITY": ("CLAIMED", "EVIDENCED", "APPROVED_FOR_ACTION", "SUSPENDED", "REVOKED", "EXPIRED"),
}
_NEWER_EVIDENCE = """
    SELECT (SELECT count(*) FROM org.kyb_evidence WHERE case_id = :c AND created_at > :t)
         + (SELECT count(*) FROM org.kyb_proof WHERE case_id = :c AND created_at > :t)
         + (SELECT count(*) FROM org.kyb_authority_document WHERE case_id = :c AND created_at > :t)
         + (SELECT count(*) FROM org.ownership_graph WHERE created_at > :t)
"""


def view(r: Any) -> dict[str, Any]:
    return {
        "decision_id": str(r.decision_id), "case_id": str(r.case_id), "claim": r.claim, "version": r.version, "state": r.state,
        "reason_codes": list(r.reason_codes), "rationale": r.rationale, "evidence_refs": list(r.evidence_refs), "policy_version": r.policy_version,
        "maker": str(r.maker), "made_at": r.made_at.isoformat(), "status": r.status, "checker": str(r.checker) if r.checker else None,
        "checked_at": r.checked_at.isoformat() if r.checked_at else None,
    }  # fmt: skip


async def _current(conn: AsyncConnection, case_id: str, claim: str) -> int:
    v = (await conn.execute(text("SELECT max(version) FROM org.kyb_claim_decision WHERE case_id = :c AND claim = :k AND status = 'FINALIZED'"),
                            {"c": uuid.UUID(case_id), "k": claim})).scalar()  # fmt: skip
    return int(v or 0)


async def propose(conn: AsyncConnection, tenant_id: str, *, maker: str, case_id: str, claim: str, state: str, reason_codes: list[str], rationale: str,
                  evidence_refs: list[str], policy_version: str, expected_version: int, now: datetime) -> dict[str, Any]:  # fmt: skip
    if claim not in STATES or state not in STATES[claim]:
        raise MandateError("CLAIM_STATE_INVALID", f"{claim}: {', '.join(STATES.get(claim, ()))}")
    if not reason_codes or not evidence_refs or len(rationale.strip()) < 20:
        raise MandateError(
            "CLAIM_RATIONALE_REQUIRED",
            "reason codes, evidence and a rationale of at least 20 characters",
        )  # item 3
    if (
        await conn.execute(
            text("SELECT 1 FROM org.kyb_case WHERE case_id = :c"), {"c": uuid.UUID(case_id)}
        )
    ).first() is None:
        raise MandateError("CASE_NOT_FOUND", case_id)
    if await _current(conn, case_id, claim) != expected_version:
        raise MandateError(
            "CLAIM_VERSION_STALE", "another decision was finalized for this claim; reload it"
        )
    row = (await conn.execute(
        text("INSERT INTO org.kyb_claim_decision (decision_id, tenant_id, case_id, claim, version, state, reason_codes, rationale, evidence_refs, "
             "policy_version, maker, made_at, status) VALUES (:d, :t, :c, :k, :v, :s, :rc, :r, :e, :p, :m, :now, 'PROPOSED') RETURNING *"),
        {"d": uuid.uuid4(), "t": uuid.UUID(tenant_id), "c": uuid.UUID(case_id), "k": claim, "v": expected_version + 1, "s": state,
         "rc": sorted(set(reason_codes)), "r": rationale.strip(), "e": list(dict.fromkeys(evidence_refs)), "p": policy_version, "m": uuid.UUID(maker),
         "now": now},
    )).one()  # fmt: skip
    return view(row)


async def check(
    conn: AsyncConnection,
    tenant_id: str,
    *,
    checker: str,
    decision_id: str,
    finalize: bool,
    note: str,
    now: datetime,
) -> dict[str, Any]:
    r = (
        await conn.execute(
            text("SELECT * FROM org.kyb_claim_decision WHERE decision_id = :d FOR UPDATE"),
            {"d": uuid.UUID(decision_id)},
        )
    ).first()
    if r is None:
        raise MandateError("CLAIM_DECISION_NOT_FOUND", decision_id)
    if str(r.maker) == checker:
        raise MandateError("CHECKER_IS_MAKER", "a different person checks the decision")
    if r.status != "PROPOSED":
        raise MandateError("CLAIM_DECISION_ALREADY_CHECKED", r.status)
    if finalize:
        await conn.execute(
            text("SELECT pg_advisory_xact_lock(hashtext(:k))"), {"k": f"{r.case_id}:{r.claim}"}
        )  # one finalization per claim at a time
        if await _current(conn, str(r.case_id), r.claim) != r.version - 1:
            raise MandateError(
                "CLAIM_VERSION_STALE",
                "a newer decision was finalized; this one can only be returned",
            )
        if int(
            (await conn.execute(text(_NEWER_EVIDENCE), {"c": r.case_id, "t": r.made_at})).scalar()
            or 0
        ):
            raise MandateError(
                "EVIDENCE_CHANGED_SINCE_PROPOSAL", "new evidence arrived; the maker proposes again"
            )  # QA-27
    row = (await conn.execute(
        text("UPDATE org.kyb_claim_decision SET status = :s, checker = :c, checked_at = :now, checker_note = :n WHERE decision_id = :d RETURNING *"),
        {"s": "FINALIZED" if finalize else "RETURNED", "c": uuid.UUID(checker), "now": now, "n": note.strip()[:2000] or None, "d": r.decision_id},
    )).one()  # fmt: skip
    if finalize:
        from zid_platform.modules.organization.application.kyb_events import claim_finalized

        await claim_finalized(conn, tenant_id, row)
    return view(row)


async def claims(conn: AsyncConnection, case_id: str) -> dict[str, Any]:
    """GET /v1/kyb/cases/{id}/claims (section 10): each claim's finalized state, kept apart, and what is waiting for a checker. No overall verdict."""
    rows = (await conn.execute(text("SELECT * FROM org.kyb_claim_decision WHERE case_id = :c ORDER BY claim, version DESC, made_at DESC"),
                               {"c": uuid.UUID(case_id)})).all()  # fmt: skip
    out: dict[str, Any] = {}
    for claim in STATES:
        mine = [r for r in rows if r.claim == claim]
        final = next((r for r in mine if r.status == "FINALIZED"), None)
        out[claim] = {
            "state": final.state if final else "NOT_DECIDED", "version": final.version if final else 0,
            "decision": view(final) if final else None, "pending": [view(r) for r in mine if r.status == "PROPOSED"],
        }  # fmt: skip
    return {"case_id": case_id, "claims": out}
