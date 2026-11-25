"""Zoiko iD Pass issuance (ZID-CP-WF11 05.02, 06 Credential issuance, 07 POST /v1/pass/offers, PASS-03).

An offer is minted only for the person's own ACCEPTED enrollment whose source still holds (verification port). It is an OID4VCI 1.0 pre-authorized
code offer with a transaction code; only hashes are stored. Redemption happens in the person's own authenticated session (a stolen offer cannot
enroll someone else, QA-PASS-006), once (QA-PASS-005), before expiry (QA-PASS-007), with at most MAX_TX_ATTEMPTS wrong transaction codes, and with
a key proof from the wallet (OID4VCI 8.2.1.1). The source is checked again at redemption: a decision revoked since the offer issues nothing.

The credential is signed by the platform's credential keyring (QA-PASS-010) through the same `issuer.mint` as every other credential. Claims are
disclosable booleans plus the proofing grade; the evidence reference stays in the issuance record, never in the credential (05.06 item 5).
Only SD-JWT VC is issued today: another format is refused rather than pretended (05.12 item 3).
"""

from __future__ import annotations

import hashlib
import secrets
import uuid
from datetime import datetime, timedelta
from typing import Any

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncConnection

from zid_platform.modules.credential.application import issuer as issuing
from zid_platform.modules.credential.domain.credentials import CredentialError
from zid_platform.modules.verification.ports import pass_enrollment_for_issuance

OFFER_TTL = timedelta(minutes=10)
MAX_TX_ATTEMPTS = 3
PRE_AUTH_GRANT = "urn:ietf:params:oauth:grant-type:pre-authorized_code"


def _h(*parts: str) -> str:
    return hashlib.sha256("\x1f".join(parts).encode()).hexdigest()


def configuration_id(schema_id: str, version: int) -> str:
    return f"zoiko_pass.{schema_id}.v{version}"


def credential_type(schema_id: str, version: int) -> str:
    return f"urn:zoiko-id:pass:{schema_id}:{version}"


async def create_offer(conn: AsyncConnection, settings: issuing.IssuerSettings, *, tenant_id: str, principal_id: str, enrollment_id: str,
                       now: datetime) -> dict[str, Any]:  # fmt: skip
    e = await pass_enrollment_for_issuance(conn, enrollment_id, principal_id, now)
    if e is None:
        raise CredentialError("ENROLLMENT_NOT_FOUND")
    if not e["eligible"]:
        raise CredentialError("ISSUANCE_NOT_ELIGIBLE", ",".join(e["reasons"]))
    if e["format"] != "SD_JWT_VC":
        raise CredentialError("FORMAT_NOT_ISSUABLE", "Only SD-JWT VC is issued today.")
    await conn.execute(text("UPDATE cred.pass_offer SET status = 'SUPERSEDED' WHERE enrollment_id = :e AND status = 'OPEN'"),
                       {"e": uuid.UUID(enrollment_id)})  # fmt: skip
    offer_id, code, tx = uuid.uuid4(), secrets.token_urlsafe(32), f"{secrets.randbelow(10**6):06d}"
    await conn.execute(
        text("INSERT INTO cred.pass_offer (offer_id, tenant_id, enrollment_id, subject_principal_id, code_hash, tx_code_hash, status, created_at, expires_at) "
             "VALUES (:o, :t, :e, :s, :c, :x, 'OPEN', :now, :exp)"),
        {"o": offer_id, "t": uuid.UUID(tenant_id), "e": uuid.UUID(enrollment_id), "s": uuid.UUID(principal_id), "c": _h(code),
         "x": _h(str(offer_id), tx), "now": now, "exp": now + OFFER_TTL},
    )  # fmt: skip
    return {
        "offer_id": str(offer_id),
        "expires_at": (now + OFFER_TTL).isoformat(),
        "credential_offer": {
            "credential_issuer": settings.issuer,
            "credential_configuration_ids": [configuration_id(e["schema_id"], e["schema_version"])],
            "grants": {PRE_AUTH_GRANT: {"pre-authorized_code": code, "tx_code": {"length": 6, "input_mode": "numeric",
                                                                               "description": "The code shown in your Zoiko iD session"}}},
        },
        "tx_code": tx,  # shown to the person in their own session, never put in the offer link
        "claims": e["claims"],
        "assurance": {"proofing_grade": e["grade"], "credential_protection": "SOFTWARE_OR_DEVICE_KEY_UNATTESTED"},  # 05.02 item 6: separately
    }


async def redeem(conn: AsyncConnection, settings: issuing.IssuerSettings, *, tenant_id: str, principal_id: str, code: str, tx_code: str,
                 proof: str, now: datetime) -> dict[str, Any]:  # fmt: skip
    """The credential, or {"error": ...}. An error is returned, not raised, so a wrong transaction code is counted when the transaction commits."""
    row = (await conn.execute(
        text("SELECT offer_id, enrollment_id, subject_principal_id, tx_code_hash, tx_attempts, status, expires_at FROM cred.pass_offer "
             "WHERE code_hash = :c FOR UPDATE"), {"c": _h(code)},
    )).first()  # fmt: skip
    if row is None or str(row.subject_principal_id) != principal_id:
        return {"error": "invalid_grant", "error_description": "OFFER_NOT_FOUND"}  # another person's offer looks like no offer
    if row.status == "REDEEMED":
        return {"error": "invalid_grant", "error_description": "ISSUANCE_ALREADY_COMPLETED"}
    if row.status != "OPEN":
        return {"error": "invalid_grant", "error_description": f"OFFER_{row.status}"}
    if row.expires_at <= now:
        return {"error": "invalid_grant", "error_description": "OFFER_EXPIRED"}
    if not secrets.compare_digest(row.tx_code_hash, _h(str(row.offer_id), tx_code)):
        locked = row.tx_attempts + 1 >= MAX_TX_ATTEMPTS
        await conn.execute(text("UPDATE cred.pass_offer SET tx_attempts = tx_attempts + 1, status = CASE WHEN :l THEN 'LOCKED' ELSE status END "
                                "WHERE offer_id = :o"), {"l": locked, "o": row.offer_id})  # fmt: skip
        return {"error": "invalid_grant", "error_description": "OFFER_LOCKED" if locked else "TX_CODE_INVALID"}
    e = await pass_enrollment_for_issuance(conn, str(row.enrollment_id), principal_id, now)
    if e is None or not e["eligible"]:
        return {"error": "invalid_grant", "error_description": "ISSUANCE_NOT_ELIGIBLE"}
    try:
        holder = issuing._holder_key(settings, proof, now)
    except CredentialError as err:
        return {"error": "invalid_nonce" if err.code == "INVALID_NONCE" else "invalid_proof", "error_description": err.code}
    expires = min(now + issuing.CREDENTIAL_TTL, e["source_valid_until"]) if e["source_valid_until"] else now + issuing.CREDENTIAL_TTL
    values: dict[str, Any] = {c: True for c in e["claims"]}
    values["proofing_grade"] = e["grade"]
    out = await issuing.mint(
        conn, settings, tenant_id=tenant_id, subject_principal_id=principal_id, credential_type=credential_type(e["schema_id"], e["schema_version"]),
        configuration_id=None, holder=holder, values=values, names=(*e["claims"], "proofing_grade"), transaction=f"pass-offer:{row.offer_id}",
        expires_at=expires, now=now,
        record={"pass_schema_id": e["schema_id"], "pass_schema_version": e["schema_version"], "pass_evidence_ref": e["evidence_ref"]},
    )  # fmt: skip
    await conn.execute(text("UPDATE cred.pass_offer SET status = 'REDEEMED', redeemed_at = :now, credential_id = :c WHERE offer_id = :o"),
                       {"now": now, "c": uuid.UUID(out["credential_id"]), "o": row.offer_id})  # fmt: skip
    return out
