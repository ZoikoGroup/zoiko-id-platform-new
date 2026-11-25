"""Zoiko iD Pass relying-party requests (ZID-CP-WF11 05.04, PASS-05).

A request is made only by a relying party that is a verified company now (WF-06, K2 or higher), with an ACTIVE, unexpired registration for this
exact purpose (WF-10 client), asking only for claims that registration allows and that the approved Pass schema carries, and returning to an origin
on one of its verified domains. Anything else is refused before a request exists (hard block, 05.04 item 5).

The request object is signed by the platform (typ oauth-authz-req+jwt) and binds client, audience, nonce, expiry, response origin and the exact
claim query; its digest is what the holder's approval will be bound to (05.05 item 3). The holder sees the RP's verified domain, purpose, each field
as required or optional, and the declared retention, never anything the RP typed about itself.
"""

from __future__ import annotations

import hashlib
import secrets
import uuid
from datetime import datetime, timedelta
from typing import Any
from urllib.parse import urlsplit

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncConnection

from zid_platform.modules.credential.application import issuer as issuing
from zid_platform.modules.credential.application.pass_issuer import credential_type
from zid_platform.modules.credential.domain.credentials import CredentialError
from zid_platform.modules.organization.ports import company_claim
from zid_platform.modules.tenant.ports import verified_domains
from zid_platform.modules.verification.ports import pass_schema_claims

REQUEST_TTL = timedelta(minutes=5)
REQUEST_TYP = "oauth-authz-req+jwt"
REPORT = {"route": "REPORT_REQUEST", "detail": "Do not share. You can report this request to Zoiko iD support."}


def _blocked(code: str) -> dict[str, Any]:
    return {"blocked": True, "code": code, "report": dict(REPORT)}


async def create(
    conn: AsyncConnection, settings: issuing.IssuerSettings, *, tenant_id: str, client_id: str, purpose: str, schema_id: str,
    required: list[str], optional: list[str], return_origin: str, environment: str, now: datetime,
) -> dict[str, Any]:  # fmt: skip
    reg = (await conn.execute(
        text("SELECT allowed_attributes, retention_days FROM cred.rp_registration "
             "WHERE client_id = :c AND purpose = :p AND status = 'ACTIVE' AND valid_to > :now"),
        {"c": client_id, "p": purpose, "now": now},
    )).first()  # fmt: skip
    kyb = await company_claim(conn, tenant_id)
    if reg is None or kyb is None:
        raise CredentialError("RP_UNTRUSTED", "No verified company with an active registration for this purpose.")
    asked = [*required, *optional]
    if not required or len(set(asked)) != len(asked):
        raise CredentialError("CLAIMS_INVALID", "Ask for each claim once, with at least one required.")
    if not set(asked) <= set(reg.allowed_attributes):
        raise CredentialError("CLAIM_NOT_PERMITTED_FOR_PURPOSE")
    schema = await pass_schema_claims(conn, schema_id)
    if schema is None or not set(asked) <= {*schema["claims"], "proofing_grade"}:  # the issuer adds the grade to every Pass
        raise CredentialError("CLAIM_NOT_IN_SCHEMA")
    parts = urlsplit(return_origin)
    host = (parts.hostname or "").lower()
    domain = next((d for d in await verified_domains(conn) if host == d or host.endswith("." + d)), None)
    if parts.scheme != "https" or domain is None:
        raise CredentialError("RETURN_ORIGIN_NOT_VERIFIED")
    origin = f"{parts.scheme}://{parts.netloc}"
    request_id, nonce, iat = uuid.uuid4(), secrets.token_urlsafe(24), int(now.timestamp())
    jwt = settings.keyring.sign(
        {
            "iss": settings.issuer, "aud": "https://self-issued.me/v2", "client_id": client_id, "response_type": "vp_token",
            "response_mode": "direct_post", "response_uri": f"{settings.issuer.rstrip('/')}/v1/pass/presentations/{request_id}",
            "nonce": nonce, "state": str(request_id), "iat": iat, "exp": iat + int(REQUEST_TTL.total_seconds()),
            "dcql_query": {"credentials": [{"id": "pass", "format": "dc+sd-jwt", "meta": {"vct_values": [credential_type(schema_id, schema["version"])]},
                                            "claims": [{"path": [c]} for c in asked]}]},
            "zid_rp": {"domain": domain, "purpose": purpose, "return_origin": origin, "environment": environment},
        },
        typ=REQUEST_TYP,
    )  # fmt: skip
    digest = hashlib.sha256(jwt.encode()).hexdigest()
    await conn.execute(
        text("INSERT INTO cred.pass_presentation_request (request_id, rp_tenant_id, client_id, purpose, schema_id, required_claims, optional_claims, "
             "retention_days, rp_domain, rp_kyb_claim, return_origin, environment, nonce, request_jwt, request_digest, created_at, expires_at) "
             "VALUES (:i, :t, :c, :p, :s, :rq, :op, :rd, :d, :k, :ro, :e, :n, :j, :g, :now, :exp)"),
        {"i": request_id, "t": uuid.UUID(tenant_id), "c": client_id, "p": purpose, "s": schema_id, "rq": required, "op": optional,
         "rd": reg.retention_days, "d": domain, "k": kyb[0], "ro": origin, "e": environment, "n": nonce, "j": jwt, "g": digest,
         "now": now, "exp": now + REQUEST_TTL},
    )  # fmt: skip
    return {"request_id": str(request_id), "request": jwt, "request_digest": digest, "expires_at": (now + REQUEST_TTL).isoformat()}


async def holder_view(conn: AsyncConnection, settings: issuing.IssuerSettings, request_id: str, principal_id: str, now: datetime) -> dict[str, Any]:
    """What the wallet shows before any approval (05.04 items 3, 5, 6). Unknown, altered or expired requests are hard-blocked."""
    r = (await conn.execute(text("SELECT * FROM cred.pass_presentation_request WHERE request_id = :i"), {"i": uuid.UUID(request_id)})).first()
    if r is None:
        return _blocked("RP_UNTRUSTED")
    try:
        settings.keyring.verify(r.request_jwt, typ=REQUEST_TYP)
    except Exception:  # noqa: BLE001 - any failure is the same hard block
        return _blocked("RP_UNTRUSTED")
    if hashlib.sha256(r.request_jwt.encode()).hexdigest() != r.request_digest:
        return _blocked("RP_UNTRUSTED")
    if r.expires_at <= now:
        return {"blocked": True, "code": "PRESENTATION_EXPIRED"}
    held = (await conn.execute(
        text("SELECT credential_id FROM cred.credential_record WHERE subject_principal_id = :s AND pass_schema_id = :sid "
             "AND status = 'VALID' AND (expires_at IS NULL OR expires_at > :now) ORDER BY issued_at DESC"),
        {"s": uuid.UUID(principal_id), "sid": r.schema_id, "now": now},
    )).all()  # fmt: skip
    return {
        "blocked": False, "request_id": str(r.request_id), "request_digest": r.request_digest, "expires_at": r.expires_at.isoformat(),
        "recipient": {"verified_domain": r.rp_domain, "client_id": r.client_id, "company_verification": r.rp_kyb_claim, "environment": r.environment},
        "purpose": r.purpose, "retention_days": r.retention_days,
        "fields": [{"claim": c, "required": True} for c in r.required_claims]
        + [{"claim": c, "required": False, "selected": False} for c in r.optional_claims],
        "eligible_credentials": [str(h.credential_id) for h in held],  # the holder picks; nothing is sent without their approval
        "decline": {"route": "DECLINE"}, "report": dict(REPORT),
    }  # fmt: skip
