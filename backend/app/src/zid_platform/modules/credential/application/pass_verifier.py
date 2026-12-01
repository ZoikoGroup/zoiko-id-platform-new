"""Zoiko iD Pass presentation verifier (ZID-CP-WF11 05.08, 07 POST /v1/pass/presentations/verify, PASS-06/07).

The wallet posts its vp_token to the request's response_uri in the holder's own session. It is accepted only when every check holds:
- the request exists, is unexpired, `state` names it, and this holder APPROVED it (the share receipt);
- the issuer JWT is signed by the Zoiko iD credential keyring (no other issuer, whatever its signature math says: 05.08 item 6), with the exact
  credential type the request named, and is unexpired;
- the disclosures are exactly the approved claim names and match the signed digests (05.05; a tampered or extra disclosure fails);
- the key-binding JWT is signed by the credential's own cnf key, for this client and nonce, fresh, over this exact presentation;
- the credential is the one the holder approved and its issuer status is VALID now; unknown is never active (05.08 item 4);
- one response per request: a second is a replay.

The result keeps cryptographic validity, holder binding, status, source assurance and the relying party's own business decision apart: a valid
proof is never "customer accepted" (Invariant E, QA-PASS-030). The relying party reads it for its own request only.
"""

from __future__ import annotations

import json
import uuid
from datetime import datetime, timedelta
from typing import Any

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncConnection
from zid_crypto import CryptoError, verify_external_jws

from zid_platform.modules.credential.application import issuer as issuing
from zid_platform.modules.credential.application.pass_issuer import credential_type
from zid_platform.modules.credential.domain.credentials import (
    KB_TYP,
    CredentialError,
    disclose,
    sd_hash,
    split_presentation,
)
from zid_platform.modules.credential.domain.pass_disclosure import DisclosureError, check_exact

KB_MAX_AGE = timedelta(minutes=5)


def _fail(code: str) -> dict[str, Any]:
    return {"accepted": False, "code": code}


async def respond(conn: AsyncConnection, settings: issuing.IssuerSettings, *, principal_id: str, request_id: str, state: str, vp_token: str,
                  now: datetime) -> dict[str, Any]:  # fmt: skip
    r = (
        await conn.execute(
            text("SELECT * FROM cred.pass_presentation_request WHERE request_id = :i"),
            {"i": uuid.UUID(request_id)},
        )
    ).first()
    if r is None or state != request_id:
        return _fail("RP_UNTRUSTED")
    if r.expires_at <= now:
        return _fail("PRESENTATION_EXPIRED")
    receipt = (await conn.execute(
        text("SELECT receipt_id, credential_id, disclosed_claims FROM cred.pass_share_receipt "
             "WHERE request_id = :i AND subject_principal_id = :s AND decision = 'APPROVED'"),
        {"i": r.request_id, "s": uuid.UUID(principal_id)},
    )).first()  # fmt: skip
    if receipt is None:
        return _fail("CONSENT_MISSING")  # QA-PASS-045
    try:
        parts = split_presentation(vp_token)
        try:
            _, payload = settings.keyring.verify(parts.issuer_jwt, typ="dc+sd-jwt")
        except CryptoError:
            return _fail(
                "ISSUER_UNTRUSTED"
            )  # QA-PASS-026, 027, 028: tampered, unknown issuer or algorithm
        if payload.get("iss") != settings.issuer:
            return _fail("ISSUER_UNTRUSTED")
        version = str(payload.get("vct", "")).rsplit(":", 1)[-1]
        if not version.isdigit() or payload.get("vct") != credential_type(
            r.schema_id, int(version)
        ):
            return _fail("CREDENTIAL_TYPE_MISMATCH")  # only the schema the request named
        if now.timestamp() >= float(payload.get("exp", 0)):
            return _fail("CREDENTIAL_EXPIRED")
        names = check_exact(vp_token, list(receipt.disclosed_claims))
        claims = disclose(payload, parts.disclosures)
    except DisclosureError as e:
        return _fail(e.code)
    except CredentialError as e:
        return _fail(e.code)
    jwk = (payload.get("cnf") or {}).get("jwk")
    if not isinstance(jwk, dict) or parts.kb_jwt is None:
        return _fail("HOLDER_BINDING_MISSING")
    try:
        _, kb = verify_external_jws(
            parts.kb_jwt, keys=[jwk], algorithms=["ES256", "Ed25519"], typ=KB_TYP
        )
    except CryptoError:
        return _fail("HOLDER_BINDING_INVALID")  # QA-PASS-029
    iat = kb.get("iat")
    if kb.get("aud") != r.client_id:
        return _fail("WRONG_CLIENT")  # QA-PASS-022
    if kb.get("nonce") != r.nonce:
        return _fail("PRESENTATION_REPLAY")  # QA-PASS-021, 023
    if not isinstance(iat, int | float) or abs(now.timestamp() - iat) > KB_MAX_AGE.total_seconds():
        return _fail("HOLDER_BINDING_STALE")
    if kb.get("sd_hash") != sd_hash(parts.sd_hash_input):
        return _fail("HOLDER_BINDING_INVALID")
    st = (payload.get("status") or {}).get("status_list") or {}
    rec = (await conn.execute(
        text("SELECT credential_id, status, pass_proofing_grade FROM cred.credential_record WHERE status_ref = :u AND status_index = :x"),
        {"u": st.get("uri"), "x": st.get("idx")},
    )).first()  # fmt: skip
    if rec is None:
        return _fail("CREDENTIAL_STATUS_UNKNOWN")  # QA-PASS-033
    if rec.credential_id != receipt.credential_id:
        return _fail("CREDENTIAL_NOT_APPROVED")
    if rec.status != "VALID":
        return _fail(
            "CREDENTIAL_REVOKED" if rec.status == "REVOKED" else f"CREDENTIAL_{rec.status}"
        )  # QA-PASS-031, 032
    result = {
        "accepted": True,
        "request_id": request_id,
        "receipt_id": str(receipt.receipt_id),
        "cryptographic_validity": "VALID",
        "holder_binding": "VERIFIED",
        "credential_status": "VALID",
        "status_as_of": now.isoformat(),
        "claims": {n: claims.get(n) for n in names},
        "source_assurance": {
            "proofing_grade": rec.pass_proofing_grade
            if "proofing_grade" in names
            else "NOT_DISCLOSED"
        },
        "business_decision": "PENDING_RELYING_PARTY",  # the relying party's own policy decides; a valid proof is not acceptance
    }
    done = (await conn.execute(
        text("INSERT INTO cred.pass_presentation_result (request_id, rp_tenant_id, client_id, result, received_at) "
             "VALUES (:i, :t, :c, CAST(:r AS jsonb), :now) ON CONFLICT (request_id) DO NOTHING RETURNING 1"),
        {"i": r.request_id, "t": r.rp_tenant_id, "c": r.client_id, "r": json.dumps(result), "now": now},
    )).first()  # fmt: skip
    if done is None:
        return _fail("PRESENTATION_REPLAY")
    return {
        "accepted": True,
        "request_id": request_id,
        "receipt_id": str(receipt.receipt_id),
        "return_origin": r.return_origin,
    }


async def rp_result(
    conn: AsyncConnection, *, tenant_id: str, client_id: str, request_id: str
) -> dict[str, Any] | None:
    row = (await conn.execute(
        text("SELECT result FROM cred.pass_presentation_result WHERE request_id = :i AND rp_tenant_id = :t AND client_id = :c"),
        {"i": uuid.UUID(request_id), "t": uuid.UUID(tenant_id), "c": client_id},
    )).first()  # fmt: skip
    if row is None:
        return None
    return row.result if isinstance(row.result, dict) else json.loads(row.result)
