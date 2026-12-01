"""Corporate authority documents (ZID-CP-WF06 07.06, KYB+07).

A verified company is not a verified signer. A representative's authority rests on a document: who it empowers, for which acts, how many must sign
together, from when and until when, and what kind of issuer stands behind it (07.06 items 1 and 4). A second person verifies it before a mandate may
rest on it; a mandate that cites it never reaches beyond it (no other person, no other act, no later end, no fewer signers); withdrawing it revokes
every mandate resting on it at once (item 5). Nothing here is labelled GLEIF vLEI unless the document itself is a qualified vLEI role credential.
"""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncConnection

from zid_platform.modules.evidence.ports import AuditFacts, EvidenceClass, record_audit
from zid_platform.modules.organization.domain.kyb_grade import BINDING_ACTIONS
from zid_platform.modules.organization.domain.kyb_mandate import MandateError

KINDS = (
    "OFFICE_RECORD",
    "CONSTITUTION",
    "BOARD_RESOLUTION",
    "POWER_OF_ATTORNEY",
    "SIGNED_DELEGATION",
    "VLEI_ROLE",
)
ISSUERS = ("GOVERNMENT", "ORGANIZATION", "NOTARIZED", "QVI_VLEI", "DOCUMENT_REVIEWED")


def state(r: Any, now: datetime) -> str:
    if r.withdrawn_at:
        return "WITHDRAWN"
    if r.expires_at and r.expires_at <= now:
        return "EXPIRED"
    if r.verified_by is None:
        return "PENDING_VERIFICATION"
    return "ACTIVE" if r.effective_from <= now else "NOT_YET_EFFECTIVE"


def view(r: Any, now: datetime) -> dict[str, Any]:
    return {
        "document_id": str(r.document_id), "case_id": str(r.case_id), "kind": r.kind, "issuer_class": r.issuer_class, "source_ref": r.source_ref,
        "proof_id": str(r.proof_id) if r.proof_id else None, "document_hash": r.document_hash, "persons": [str(p) for p in r.persons],
        "powers": list(r.powers), "signers_required": r.signers_required, "effective_from": r.effective_from.isoformat(),
        "expires_at": r.expires_at.isoformat() if r.expires_at else None, "recorded_by": str(r.recorded_by),
        "verified_by": str(r.verified_by) if r.verified_by else None, "state": state(r, now),
        "limitations": _limits(r),
    }  # fmt: skip


def _limits(r: Any) -> list[str]:
    """What this source does not prove, said plainly (07.06 item 4)."""
    out = []
    if r.issuer_class == "DOCUMENT_REVIEWED":
        out.append("Reviewed from a copy: not confirmed with the issuer.")
    if r.kind == "OFFICE_RECORD":
        out.append(
            "An office listing alone does not prove signing power where the constitution limits it or joint signature is required."
        )
    if r.signers_required > 1:
        out.append(f"{r.signers_required} of the named persons must sign together.")
    if r.kind == "VLEI_ROLE" and r.issuer_class != "QVI_VLEI":
        out.append("Not a qualified vLEI: no qualified issuer chain was validated.")
    return out


async def _audit(
    conn: AsyncConnection,
    tenant_id: str,
    actor: str,
    action: str,
    ref: str,
    now: datetime,
    details: dict[str, Any],
) -> None:
    await record_audit(conn, tenant_id, AuditFacts(
        event_type=f"organization.authority_document.{action}", actor_type="HUMAN", action=action, target_type="kyb_authority_document",
        target_ref=ref, outcome="SUCCESS", evidence_class=EvidenceClass.E2, occurred_at=now, actor_principal_id=actor, source_service="organization",
        source_event_id=str(uuid.uuid5(uuid.NAMESPACE_URL, f"authdoc:{ref}:{action}")), details=details,
    ))  # fmt: skip


async def record(conn: AsyncConnection, tenant_id: str, *, recorder: str, case_id: str, kind: str, issuer_class: str, source_ref: str,
                 proof_id: str | None, document_hash: str | None, persons: list[str], powers: list[str], signers_required: int,
                 effective_from: datetime, expires_at: datetime | None, now: datetime) -> dict[str, Any]:  # fmt: skip
    if kind not in KINDS or issuer_class not in ISSUERS:
        raise MandateError("AUTHORITY_DOCUMENT_INVALID", "kind or issuer_class")
    if issuer_class == "QVI_VLEI" and kind != "VLEI_ROLE":
        raise MandateError(
            "AUTHORITY_DOCUMENT_INVALID",
            "only a vLEI role credential comes from a qualified vLEI issuer",
        )
    clean = sorted(set(powers))
    if not clean or any(p not in BINDING_ACTIONS for p in clean):
        raise MandateError(
            "MANDATE_POWERS_INVALID",
            ", ".join(p for p in clean if p not in BINDING_ACTIONS) or "none named",
        )
    people = list(dict.fromkeys(persons))
    if not 1 <= signers_required <= len(people):
        raise MandateError(
            "AUTHORITY_QUORUM_INVALID", "the quorum is between one and the number of persons named"
        )
    if expires_at is not None and expires_at <= effective_from:
        raise MandateError("MANDATE_WINDOW_INVALID", "it must end after it takes effect")
    if (
        await conn.execute(
            text("SELECT 1 FROM org.kyb_case WHERE case_id = :c"), {"c": uuid.UUID(case_id)}
        )
    ).first() is None:
        raise MandateError("CASE_NOT_FOUND", case_id)
    row = (await conn.execute(
        text("INSERT INTO org.kyb_authority_document (document_id, tenant_id, case_id, kind, issuer_class, source_ref, proof_id, document_hash, persons, "
             "powers, signers_required, effective_from, expires_at, recorded_by, created_at) VALUES (:d, :t, :c, :k, :i, :s, :p, :h, :pe, :pw, :q, :ef, "
             ":ex, :by, :now) RETURNING *"),
        {"d": uuid.uuid4(), "t": uuid.UUID(tenant_id), "c": uuid.UUID(case_id), "k": kind, "i": issuer_class, "s": source_ref.strip(),
         "p": uuid.UUID(proof_id) if proof_id else None, "h": document_hash, "pe": [uuid.UUID(p) for p in people], "pw": clean,
         "q": signers_required, "ef": effective_from, "ex": expires_at, "by": uuid.UUID(recorder), "now": now},
    )).one()  # fmt: skip
    await _audit(
        conn,
        tenant_id,
        recorder,
        "recorded",
        str(row.document_id),
        now,
        {"kind": kind, "issuer_class": issuer_class},
    )
    return view(row, now)


async def _load(conn: AsyncConnection, document_id: str, *, lock: bool = False) -> Any:
    row = (await conn.execute(text("SELECT * FROM org.kyb_authority_document WHERE document_id = :d" + (" FOR UPDATE" if lock else "")),
                              {"d": uuid.UUID(document_id)})).first()  # fmt: skip
    if row is None:
        raise MandateError("AUTHORITY_DOCUMENT_NOT_FOUND", document_id)
    return row


async def verify(
    conn: AsyncConnection, tenant_id: str, *, verifier: str, document_id: str, now: datetime
) -> dict[str, Any]:
    r = await _load(conn, document_id, lock=True)
    if str(r.recorded_by) == verifier:
        raise MandateError("VERIFIER_IS_RECORDER", "a second person verifies the document")
    if r.verified_by is not None or r.withdrawn_at is not None:
        raise MandateError("AUTHORITY_DOCUMENT_NOT_PENDING", state(r, now))
    row = (await conn.execute(text("UPDATE org.kyb_authority_document SET verified_by = :v, verified_at = :now WHERE document_id = :d RETURNING *"),
                              {"v": uuid.UUID(verifier), "now": now, "d": r.document_id})).one()  # fmt: skip
    await _audit(conn, tenant_id, verifier, "verified", document_id, now, {})
    return view(row, now)


async def withdraw(
    conn: AsyncConnection,
    tenant_id: str,
    *,
    actor: str,
    document_id: str,
    reason: str,
    now: datetime,
) -> dict[str, Any]:
    """The document no longer stands (superseded, revoked by the board, found false): every mandate resting on it is revoked in the same transaction."""
    if not 10 <= len(reason.strip()) <= 2000:
        raise MandateError("REASON_TOO_SHORT", "between 10 and 2000 characters")
    r = await _load(conn, document_id, lock=True)
    if r.withdrawn_at is not None:
        raise MandateError("AUTHORITY_DOCUMENT_NOT_PENDING", "WITHDRAWN")
    row = (await conn.execute(
        text("UPDATE org.kyb_authority_document SET withdrawn_at = :now, withdrawn_by = :a, withdrawn_reason = :r WHERE document_id = :d RETURNING *"),
        {"now": now, "a": uuid.UUID(actor), "r": reason.strip(), "d": r.document_id},
    )).one()  # fmt: skip
    gone = await conn.execute(
        text(
            "UPDATE org.kyb_mandate SET revoked_at = :now, revoked_by = :a, revoked_reason = :r WHERE authority_document_id = :d AND revoked_at IS NULL "
            "RETURNING mandate_id"
        ),
        {
            "now": now,
            "a": uuid.UUID(actor),
            "r": f"Authority document withdrawn: {reason.strip()}"[:2000],
            "d": r.document_id,
        },
    )
    revoked = [str(x.mandate_id) for x in gone.all()]
    from zid_platform.modules.organization.application.kyb_events import announce_mandate

    for mid in (
        revoked
    ):  # 07.11 item 4: each dependent mandate is announced, so relying parties stop at once
        await announce_mandate(
            conn, tenant_id, mid, state="revoked", reason="ROOT_AUTHORITY_WITHDRAWN"
        )
    await _audit(
        conn,
        tenant_id,
        actor,
        "withdrawn",
        document_id,
        now,
        {"mandates_revoked": str(len(revoked))},
    )
    from zid_platform.modules.organization.application.kyb_company import reassess

    await reassess(conn, tenant_id, trigger="AUTHORITY_DOCUMENT_WITHDRAWN", actor=actor, now=now)
    return {**view(row, now), "mandates_revoked": len(revoked)}


async def documents(conn: AsyncConnection, case_id: str, now: datetime) -> list[dict[str, Any]]:
    rows = (await conn.execute(text("SELECT * FROM org.kyb_authority_document WHERE case_id = :c ORDER BY created_at DESC LIMIT 200"),
                               {"c": uuid.UUID(case_id)})).all()  # fmt: skip
    return [view(r, now) for r in rows]


async def bound(conn: AsyncConnection, document_id: str, *, person: str, powers: tuple[str, ...], valid_from: datetime,
                valid_to: datetime | None, now: datetime) -> tuple[datetime | None, int]:  # fmt: skip
    """Check a mandate against the document it cites (07.06 item 2, 07.07 item 1: no escalation) and give back the end and quorum it inherits."""
    r = await _load(conn, document_id)
    st = state(r, now)
    if st != "ACTIVE":
        raise MandateError("AUTHORITY_DOCUMENT_NOT_ACTIVE", st)
    if uuid.UUID(person) not in r.persons:
        raise MandateError(
            "MANDATE_PERSON_NOT_IN_DOCUMENT", "the document does not name this person"
        )
    beyond = sorted(set(powers) - set(r.powers))
    if beyond:
        raise MandateError("MANDATE_BEYOND_DOCUMENT", ", ".join(beyond))
    if valid_from < r.effective_from:
        raise MandateError("MANDATE_BEYOND_DOCUMENT", "it starts before the document takes effect")
    if r.expires_at is not None and (valid_to is None or valid_to > r.expires_at):
        valid_to = r.expires_at  # a mandate never outlives what it rests on
    return valid_to, r.signers_required
