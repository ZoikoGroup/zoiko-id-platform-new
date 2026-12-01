"""Authority credentials and the independent verifier (ZID-CP-WF06 07.09, 07.10, 10.2; KYB+13, KYB+14).

Issuance (07.09): only from a current mandate that rests on an active authority document, whose quorum co-signed its exact terms, whose company
has a published market pack, and whose AUTHORITY claim a second person finalized as APPROVED_FOR_ACTION. The credential follows the W3C VC 2.0
shape, is signed by Zoiko's own authority-credential key (never presented as a GLEIF vLEI / QVI issuance), names the acts and limits, and carries a
digest of the evidence, never the documents.

Verification (07.10): signature and issuer first; then a single-use (audience, nonce); then status, online by id or from a signed status the
relying party holds, which must be fresh enough or the answer is UNKNOWN_CURRENT_STATUS (never VALID_AND_CURRENT); then the transaction against the
credential's acts, limits and validity. The answer is predicates and reason codes only: no person, no document, no owner list (item 4).
"""

from __future__ import annotations

import hashlib
import uuid
from collections.abc import Callable
from datetime import datetime, timedelta
from typing import Any

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncConnection

from zid_platform.modules.organization.domain.kyb_mandate import MandateError

CREDENTIAL_TYP = "vc+jwt"
STATUS_TYP = "zoiko-authority-status+jwt"
TRUST_TIER = "ZOIKO_EVIDENCE_ISSUER"
DEFAULT_STATUS_MAX_AGE = timedelta(hours=1)
MAX_VALIDITY = timedelta(days=365)


def _iso(d: datetime) -> str:
    return d.isoformat().replace("+00:00", "Z")


async def issue(conn: AsyncConnection, tenant_id: str, *, actor: str, mandate_id: str, sign: Callable[[dict[str, Any], str], str], key_id: str,
                issuer: str, now: datetime) -> dict[str, Any]:  # fmt: skip
    from zid_platform.modules.organization.application.authority_documents import state as doc_state
    from zid_platform.modules.organization.application.claim_decisions import claims
    from zid_platform.modules.organization.application.kyb_market_policy import pack_for
    from zid_platform.modules.organization.infrastructure import kyb_store

    m = (
        await conn.execute(
            text("SELECT * FROM org.kyb_mandate WHERE mandate_id = :m"),
            {"m": uuid.UUID(mandate_id)},
        )
    ).first()
    if m is None:
        raise MandateError("MANDATE_NOT_FOUND", mandate_id)
    if (
        m.revoked_at is not None
        or now < m.valid_from
        or (m.valid_to is not None and now >= m.valid_to)
    ):
        raise MandateError("MANDATE_NOT_CURRENT", "only a current mandate is credentialed")
    if m.authority_document_id is None:
        raise MandateError(
            "ROOT_AUTHORITY_REQUIRED", "a credential follows a verified authority document"
        )
    d = (
        await conn.execute(
            text("SELECT * FROM org.kyb_authority_document WHERE document_id = :d"),
            {"d": m.authority_document_id},
        )
    ).one()
    if doc_state(d, now) != "ACTIVE":
        raise MandateError("ROOT_AUTHORITY_NOT_ACTIVE", doc_state(d, now))
    if m.second_signatory_required:
        signed = (await conn.execute(text("SELECT count(*) FROM org.kyb_mandate_cosign WHERE mandate_id = :m AND terms_hash = :h"),
                                     {"m": m.mandate_id, "h": m.terms_hash})).scalar()  # fmt: skip
        if int(signed or 0) < max(1, int(m.signers_required) - 1):
            raise MandateError("QUORUM_NOT_MET", "the co-signers have not signed these exact terms")
    case = await kyb_store.load_case(conn, tenant_id, str(d.case_id))
    if await pack_for(conn, case.jurisdiction, case.entity_form, now=now) is None:
        raise MandateError(
            "MARKET_PACK_NOT_PUBLISHED",
            "a market without signed rules issues no authority credential",
        )  # 07.12 item 1
    if (await claims(conn, str(d.case_id)))["claims"]["AUTHORITY"][
        "state"
    ] != "APPROVED_FOR_ACTION":
        raise MandateError(
            "CLAIM_NOT_APPROVED", "the authority claim is not finalized as approved for action"
        )
    cid = uuid.uuid4()
    until = min(x for x in (m.valid_to, d.expires_at, now + MAX_VALIDITY) if x is not None)
    digest = hashlib.sha256(
        f"{m.terms_hash}|{d.document_hash or d.document_id}|{d.verified_by}".encode()
    ).hexdigest()
    vc = {
        "@context": ["https://www.w3.org/ns/credentials/v2"],
        "type": ["VerifiableCredential", "ZoikoAuthorityCredential"],
        "id": f"urn:uuid:{cid}",
        "issuer": {"id": issuer, "trust_tier": TRUST_TIER, "qualified_vlei": False},
        "validFrom": _iso(now),
        "validUntil": _iso(until),
        "credentialSubject": {
            "id": f"urn:zoiko-id:principal:{m.person}", "company": f"urn:zoiko-id:kyb-case:{d.case_id}", "actions": sorted(m.powers),
            "limits": {"max_each_minor": m.max_each_minor, "max_cumulative_minor": m.max_cumulative_minor, "currency": m.currency},
            "signers_required": m.signers_required, "mandate_terms_hash": m.terms_hash,
            "authority_source": {"kind": d.kind, "issuer_class": d.issuer_class},
        },
        "credentialStatus": {"type": "ZoikoAuthorityStatus", "id": f"urn:uuid:{cid}"},
        "evidence": [{"type": "ZoikoEvidenceDigest", "digest": digest}],
    }  # fmt: skip
    token = sign(vc, CREDENTIAL_TYP)
    await conn.execute(
        text("INSERT INTO org.kyb_authority_credential (credential_id, tenant_id, mandate_id, key_id, evidence_digest, issued_by, issued_at, valid_until) "
             "VALUES (:c, :t, :m, :k, :d, :by, :now, :u)"),
        {"c": cid, "t": uuid.UUID(tenant_id), "m": m.mandate_id, "k": key_id, "d": digest, "by": uuid.UUID(actor), "now": now, "u": until},
    )  # fmt: skip
    await conn.execute(text("INSERT INTO org.authority_credential_status (credential_id, status, changed_at) VALUES (:c, 'ISSUED', :now)"),
                       {"c": cid, "now": now})  # fmt: skip
    from zid_platform.modules.organization.application.kyb_events import credential_status_changed

    await credential_status_changed(conn, tenant_id, str(cid), "ISSUED", version=1)
    return {
        "credential_id": str(cid),
        "credential": token,
        "valid_until": _iso(until),
        "issuer_trust": TRUST_TIER,
    }


async def revoke_for_mandate(
    conn: AsyncConnection, tenant_id: str, mandate_id: str, reason: str
) -> int:
    """A revoked mandate takes its credentials with it (07.06 item 5, 07.11 item 3)."""
    from zid_platform.modules.organization.application.kyb_events import credential_status_changed

    rows = (await conn.execute(
        text("UPDATE org.authority_credential_status s SET status = 'REVOKED', changed_at = now(), reason_code = :r FROM org.kyb_authority_credential c "
             "WHERE c.credential_id = s.credential_id AND c.mandate_id = :m AND s.status <> 'REVOKED' RETURNING s.credential_id"),
        {"m": uuid.UUID(mandate_id), "r": reason},
    )).all()  # fmt: skip
    for r in rows:
        await credential_status_changed(conn, tenant_id, str(r.credential_id), "REVOKED", version=2)
    return len(rows)


async def status(
    conn: AsyncConnection,
    credential_id: str,
    *,
    sign: Callable[[dict[str, Any], str], str],
    now: datetime,
) -> dict[str, Any]:
    """The credential's status as a signed object a relying party may hold and check later, offline, within its freshness limit."""
    r = (
        await conn.execute(
            text("SELECT status FROM org.authority_credential_status WHERE credential_id = :c"),
            {"c": uuid.UUID(credential_id)},
        )
    ).first()
    st = r.status if r else "UNKNOWN"
    return {"credential_id": credential_id, "status": st, "as_of": _iso(now),
            "status_token": sign({"credential_id": credential_id, "status": st, "as_of": _iso(now)}, STATUS_TYP)}  # fmt: skip


def _no(reason: str, **extra: Any) -> dict[str, Any]:
    return {"decision": "NOT_AUTHORIZED", "reason": reason, **extra}


async def verify(conn: AsyncConnection, *, presentation: str, audience: str, nonce: str, transaction: dict[str, Any], status_token: str | None,
                 status_max_age: timedelta, check: Callable[[str, str], dict[str, Any]], now: datetime) -> dict[str, Any]:  # fmt: skip
    """`check(token, typ)` verifies a Zoiko signature and returns the payload, raising on any failure (forged, untrusted or rotated-out key)."""
    try:
        vc = check(presentation, CREDENTIAL_TYP)
    except Exception:  # noqa: BLE001 - any signature failure is the same answer, without detail an attacker could use
        return _no("SIGNATURE_INVALID", signature="INVALID")
    if (
        "ZoikoAuthorityCredential" not in vc.get("type", [])
        or vc.get("issuer", {}).get("trust_tier") != TRUST_TIER
    ):
        return _no("ISSUER_NOT_TRUSTED", signature="VALID")
    seen = await conn.execute(text("INSERT INTO org.authority_verification_nonce (audience, nonce, seen_at) VALUES (:a, :n, :now) ON CONFLICT DO NOTHING"),
                              {"a": audience, "n": nonce, "now": now})  # fmt: skip
    if not seen.rowcount:
        return _no("NONCE_REPLAYED", signature="VALID")  # QA-46
    out: dict[str, Any] = {"signature": "VALID", "issuer_trust": TRUST_TIER}
    cid = str(vc.get("credentialStatus", {}).get("id", "")).removeprefix("urn:uuid:")
    if status_token is not None:  # offline: the relying party's own copy of a signed status
        try:
            st = check(status_token, STATUS_TYP)
        except Exception:  # noqa: BLE001
            return _no("STATUS_SIGNATURE_INVALID", **out)
        as_of = datetime.fromisoformat(str(st["as_of"]))
        if st.get("credential_id") != cid:
            return _no("STATUS_NOT_FOR_THIS_CREDENTIAL", **out)
        out["status_as_of"] = st["as_of"]
        if now - as_of > status_max_age:
            return {
                "decision": "UNKNOWN_CURRENT_STATUS",
                "reason": "STATUS_STALE",
                **out,
            }  # QA-45: never "valid and current"
        current = st["status"]
    else:
        r = (
            await conn.execute(
                text("SELECT status FROM org.authority_credential_status WHERE credential_id = :c"),
                {"c": uuid.UUID(cid)},
            )
        ).first()
        if r is None:
            return {"decision": "UNKNOWN_CURRENT_STATUS", "reason": "STATUS_NOT_FOUND", **out}
        current, out["status_as_of"] = r.status, _iso(now)
    if current != "ISSUED":
        return _no(
            f"CREDENTIAL_{current}", **out
        )  # QA-47: a revoked credential fails though its signature is intact
    subject = vc.get("credentialSubject", {})
    limits = subject.get("limits") or {}
    start = datetime.fromisoformat(str(vc["validFrom"]))
    end = datetime.fromisoformat(str(vc["validUntil"]))
    why = None
    if not start <= now < end:
        why = "CREDENTIAL_NOT_CURRENT"
    elif transaction.get("action") not in subject.get("actions", []):
        why = "ACTION_OUT_OF_SCOPE"  # 07.10 item 2: vendor onboarding never authorizes a contract signature
    elif limits.get("currency") is not None:
        amount, cur = transaction.get("amount_minor"), transaction.get("currency")
        if amount is None or cur != limits["currency"]:
            why = "CURRENCY_OR_AMOUNT_MISMATCH"
        elif limits.get("max_each_minor") is not None and amount > limits["max_each_minor"]:
            why = "OVER_PER_USE_CEILING"
    out["claim_scope"] = (
        "MISMATCH"
        if why in ("ACTION_OUT_OF_SCOPE", "CURRENCY_OR_AMOUNT_MISMATCH", "OVER_PER_USE_CEILING")
        else "MATCHES"
    )
    if why:
        return _no(why, **out)
    return {"decision": "AUTHORIZED", "reason": "WITHIN_CREDENTIAL", **out,
            "note": "Cumulative limits are enforced where the mandate is used, not by this check."}  # fmt: skip
