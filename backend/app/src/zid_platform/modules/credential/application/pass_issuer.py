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
from zid_crypto import jwk_thumbprint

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
            "grants": {
                PRE_AUTH_GRANT: {
                    "pre-authorized_code": code,
                    "tx_code": {
                        "length": 6,
                        "input_mode": "numeric",
                        "description": "The code shown in your Zoiko iD session",
                    },
                }
            },
        },
        "tx_code": tx,  # shown to the person in their own session, never put in the offer link
        "claims": e["claims"],
        "assurance": {
            "proofing_grade": e["grade"],
            "key_protection": "UNATTESTED",
        },  # 05.02 item 6: separately
    }


async def redeem(conn: AsyncConnection, settings: issuing.IssuerSettings, *, tenant_id: str, principal_id: str, code: str, tx_code: str,
                 proof: str, now: datetime) -> dict[str, Any]:  # fmt: skip
    """The credential, or {"error": ...}. An error is returned, not raised, so a wrong transaction code is counted when the transaction commits."""
    row = (await conn.execute(
        text("SELECT offer_id, enrollment_id, subject_principal_id, tx_code_hash, tx_attempts, status, expires_at FROM cred.pass_offer "
             "WHERE code_hash = :c FOR UPDATE"), {"c": _h(code)},
    )).first()  # fmt: skip
    if row is None or str(row.subject_principal_id) != principal_id:
        return {
            "error": "invalid_grant",
            "error_description": "OFFER_NOT_FOUND",
        }  # another person's offer looks like no offer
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
        return {
            "error": "invalid_grant",
            "error_description": "OFFER_LOCKED" if locked else "TX_CODE_INVALID",
        }
    e = await pass_enrollment_for_issuance(conn, str(row.enrollment_id), principal_id, now)
    if e is None or not e["eligible"]:
        return {"error": "invalid_grant", "error_description": "ISSUANCE_NOT_ELIGIBLE"}
    try:
        holder = issuing._holder_key(settings, proof, now)
    except CredentialError as err:
        return {
            "error": "invalid_nonce" if err.code == "INVALID_NONCE" else "invalid_proof",
            "error_description": err.code,
        }
    jkt = jwk_thumbprint(holder)
    if await _key_held_by_another(
        conn, jkt, principal_id
    ):  # PASS-04: one wallet key never holds two people's credentials
        return {"error": "invalid_proof", "error_description": "KEY_BOUND_TO_ANOTHER_HOLDER"}
    expires = (
        min(now + issuing.CREDENTIAL_TTL, e["source_valid_until"])
        if e["source_valid_until"]
        else now + issuing.CREDENTIAL_TTL
    )
    values: dict[str, Any] = {c: True for c in e["claims"]}
    values["proofing_grade"] = e["grade"]
    out = await issuing.mint(
        conn, settings, tenant_id=tenant_id, subject_principal_id=principal_id, credential_type=credential_type(e["schema_id"], e["schema_version"]),
        configuration_id=None, holder=holder, values=values, names=(*e["claims"], "proofing_grade"), transaction=f"pass-offer:{row.offer_id}",
        expires_at=expires, now=now,
        record={"pass_schema_id": e["schema_id"], "pass_schema_version": e["schema_version"], "pass_evidence_ref": e["evidence_ref"],
                "pass_proofing_grade": e["grade"], "key_protection": "UNATTESTED"},
    )  # fmt: skip
    await conn.execute(text("UPDATE cred.pass_offer SET status = 'REDEEMED', redeemed_at = :now, credential_id = :c WHERE offer_id = :o"),
                       {"now": now, "c": uuid.UUID(out["credential_id"]), "o": row.offer_id})  # fmt: skip
    return out


async def _key_held_by_another(conn: AsyncConnection, jkt: str, principal_id: str) -> bool:
    return (await conn.execute(
        text("SELECT 1 FROM cred.credential_record WHERE holder_key_thumbprint = :k AND pass_schema_id IS NOT NULL AND subject_principal_id <> :s LIMIT 1"),
        {"k": jkt, "s": uuid.UUID(principal_id)},
    )).first() is not None  # fmt: skip


async def inventory(
    conn: AsyncConnection, principal_id: str, now: datetime
) -> list[dict[str, Any]]:
    """The person's own Pass credentials in this tenant (05.03): each from its issuance record, with the source assurance, the key protection and
    the status freshness as separate fields. No claim values, no evidence reference. `status` is the issuer record as of `status_as_of`; an
    expired credential reads EXPIRED whatever its record says."""
    rows = (await conn.execute(
        text("SELECT credential_id, credential_type, issuer_identifier, issued_at, expires_at, status, holder_key_thumbprint, pass_schema_id, "
             "pass_schema_version, pass_proofing_grade, key_protection FROM cred.credential_record "
             "WHERE subject_principal_id = :s AND pass_schema_id IS NOT NULL ORDER BY issued_at DESC LIMIT 100"),
        {"s": uuid.UUID(principal_id)},
    )).all()  # fmt: skip
    return [
        {
            "credential_id": str(r.credential_id),
            "credential_type": r.credential_type,
            "issuer": r.issuer_identifier,
            "schema": {"schema_id": r.pass_schema_id, "version": r.pass_schema_version},
            "issued_at": r.issued_at.isoformat(),
            "expires_at": r.expires_at.isoformat() if r.expires_at else None,
            "status": "EXPIRED" if r.expires_at and r.expires_at <= now else r.status,
            "status_as_of": now.isoformat(),
            "status_source": "ISSUER_RECORD",
            "holder_binding": {"key_thumbprint": r.holder_key_thumbprint},
            "assurance": {
                "source_proofing_grade": r.pass_proofing_grade,
                "key_protection": r.key_protection,
            },  # separate axes, no composite score
            "display": {"conceal_claims_until_authenticated": True},
        }
        for r in rows
    ]
