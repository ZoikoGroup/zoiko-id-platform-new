"""Zoiko iD Pass enrollment notice and consent records (ZID-CP-WF11 05.01, PASS-02).

The notice is built from the approved claim schema and the claims this person's own proofing supports (PASS+01). A decision is recorded with the notice
version, its digest and the asked and served locale before anything is issued. Declining writes a record and touches nothing else: the WF-01 case,
its decision and claim are not read for writing. Withdrawal is a timestamp on the record; it is not a credential revocation (Invariant D).
"""

from __future__ import annotations

import json
import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncConnection

from zid_platform.modules.verification.application import idv_case as svc
from zid_platform.modules.verification.application import pass_eligibility as pel
from zid_platform.modules.verification.domain import pass_enrollment as pe

ISSUER = "Zoiko iD credential issuer"
RETENTION_DAYS = 365


async def build_notice(
    conn: AsyncConnection, case: svc.Case, schema_id: str, fmt: str, locale: str, now: datetime
) -> dict[str, Any]:
    result = await pel.eligibility(conn, case, schema_id, fmt, now)
    out: dict[str, Any] = {
        "eligible": result["eligible"],
        "reasons": result["reasons"],
        "locale": pe.served_locale(locale),
        "fallback": dict(pe.FALLBACK),
    }
    if not result["eligible"]:
        return {**out, "code": "ISSUANCE_NOT_ELIGIBLE", "notice": None, "notice_digest": None}
    n = pe.notice(issuer=ISSUER, schema_id=schema_id, schema_version=result["schema"]["version"], fmt=fmt,
                  claims=[c["claim"] for c in result["claims"]], market=case.market, retention_days=RETENTION_DAYS)  # fmt: skip
    return {**out, "notice": n, "notice_digest": pe.digest(n)}


async def decide(
    conn: AsyncConnection, tenant_id: str, case: svc.Case, *, schema_id: str, fmt: str, locale: str, decision: str,
    enroll_wallet: bool | None, shown_digest: str, now: datetime,
) -> dict[str, Any]:  # fmt: skip
    current = await build_notice(conn, case, schema_id, fmt, locale, now)
    pe.check_decision(decision=decision, enroll_wallet=enroll_wallet, shown_digest=shown_digest,
                      current_digest=current["notice_digest"] or "", eligible=current["eligible"])  # fmt: skip
    n = current["notice"]
    enrollment_id = uuid.uuid4()
    await conn.execute(
        text("INSERT INTO verify.pass_enrollment (enrollment_id, tenant_id, case_id, subject_principal_id, decision_version, schema_id, schema_version, "
             "credential_format, claims, decision, notice_version, notice_digest, locale_asked, locale_served, decided_at) "
             "VALUES (:e, :t, :c, :s, :dv, :sid, :sv, :f, CAST(:cl AS jsonb), :d, :nv, :nd, :la, :ls, :now)"),
        {"e": enrollment_id, "t": uuid.UUID(tenant_id), "c": uuid.UUID(case.case_id), "s": uuid.UUID(case.applicant), "dv": case.version,
         "sid": schema_id, "sv": n["schema"]["version"], "f": fmt, "cl": json.dumps(n["claims"]), "d": "ACCEPTED" if decision == "ACCEPT" else "DECLINED",
         "nv": n["notice_version"], "nd": shown_digest, "la": locale[:35], "ls": current["locale"], "now": now},
    )  # fmt: skip
    return await view(conn, str(enrollment_id)) or {}


async def view(conn: AsyncConnection, enrollment_id: str) -> dict[str, Any] | None:
    r = (await conn.execute(
        text("SELECT enrollment_id, case_id, subject_principal_id, schema_id, schema_version, credential_format, claims, decision, notice_version, "
             "notice_digest, locale_served, decided_at, withdrawn_at FROM verify.pass_enrollment WHERE enrollment_id = :e"),
        {"e": uuid.UUID(enrollment_id)},
    )).first()  # fmt: skip
    if r is None:
        return None
    return {"enrollment_id": str(r.enrollment_id), "case_id": str(r.case_id), "subject": str(r.subject_principal_id), "schema_id": r.schema_id,
            "schema_version": r.schema_version, "format": r.credential_format, "claims": r.claims if isinstance(r.claims, list) else json.loads(r.claims),
            "decision": r.decision, "notice_version": r.notice_version, "notice_digest": r.notice_digest, "locale": r.locale_served,
            "decided_at": r.decided_at.isoformat(), "withdrawn_at": r.withdrawn_at.isoformat() if r.withdrawn_at else None,
            "fallback": dict(pe.FALLBACK)}  # fmt: skip


async def withdraw(conn: AsyncConnection, enrollment_id: str, now: datetime) -> dict[str, Any]:
    done = (await conn.execute(
        text("UPDATE verify.pass_enrollment SET withdrawn_at = :now WHERE enrollment_id = :e AND decision = 'ACCEPTED' AND withdrawn_at IS NULL RETURNING 1"),
        {"now": now, "e": uuid.UUID(enrollment_id)},
    )).first()  # fmt: skip
    if done is None:
        raise pe.EnrollmentError(
            "NOT_WITHDRAWABLE",
            "Only an accepted enrollment that is not already withdrawn can be withdrawn.",
        )
    return await view(conn, enrollment_id) or {}
