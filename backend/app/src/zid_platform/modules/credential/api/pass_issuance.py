"""Zoiko iD Pass issuance (ZID-CP-WF11 07, PASS-03). Both routes act for the authenticated person only.

    POST /v1/pass/offers        mint a one-time OID4VCI pre-authorized offer for the person's own accepted enrollment   (issuer:offers.create)
    GET  /v1/pass/credentials   the person's own Pass inventory: issuer, dates, status as of now, binding key, assurance axes (pass:credentials.read)
    POST /v1/pass/credential    redeem it once, with the transaction code and the wallet's key proof (OID4VCI 1.0 errors) (issuer:offers.create)

The wallet gets its c_nonce from the issuer's existing POST /credentials/nonce.
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, Request
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel, ConfigDict, Field
from zid_db import tenant_transaction
from zid_errors import ZidError

from zid_platform.api_auth import Caller, authenticated_caller, request_engine
from zid_platform.modules.commercial.ports import METERED_EXTRAS, require_not_restricted
from zid_platform.modules.credential.api.credentials import _issuer
from zid_platform.modules.credential.application import pass_issuer as app
from zid_platform.modules.credential.application import pass_requests as rq
from zid_platform.modules.credential.application import pass_status as ps
from zid_platform.modules.credential.application import pass_verifier as vf
from zid_platform.modules.credential.domain.credentials import CredentialError
from zid_platform.modules.credential.domain.pass_disclosure import DisclosureError

router = APIRouter(tags=["pass"])
CallerDep = Annotated[Caller, Depends(authenticated_caller)]
SCOPE = "issuer:offers.create"
_STATUS = {"ENROLLMENT_NOT_FOUND": 404, "ISSUANCE_NOT_ELIGIBLE": 422, "FORMAT_NOT_ISSUABLE": 422}


class OfferIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    enrollment_id: uuid.UUID


class RedeemIn(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)
    pre_authorized_code: str = Field(alias="pre-authorized_code", min_length=20, max_length=200)
    tx_code: str = Field(pattern=r"^[0-9]{6}$")
    proofs: dict[str, list[str]]


def _scope(caller: Caller) -> None:
    if SCOPE not in caller.scope:
        raise ZidError("SCOPE_INSUFFICIENT", f"{SCOPE} is required.", http_status=403)


@router.post("/v1/pass/offers", status_code=201)
async def create_offer(body: OfferIn, request: Request, caller: CallerDep) -> Response:
    _scope(caller)
    async with tenant_transaction(request_engine(request), caller.ctx) as conn:
        await require_not_restricted(conn, METERED_EXTRAS)
        try:
            out = await app.create_offer(conn, _issuer(request), tenant_id=caller.ctx.tenant_id or "", principal_id=caller.ctx.principal_id or "",
                                         enrollment_id=str(body.enrollment_id), now=datetime.now(UTC))  # fmt: skip
        except CredentialError as e:
            raise ZidError(e.code, str(e), http_status=_STATUS.get(e.code, 422)) from e
    return JSONResponse(out, status_code=201, headers={"Cache-Control": "no-store"})


@router.post("/v1/pass/credential")
async def redeem(body: RedeemIn, request: Request, caller: CallerDep) -> Response:
    _scope(caller)
    proofs = body.proofs.get("jwt") or []
    if len(proofs) != 1:
        return JSONResponse({"error": "invalid_proof"}, status_code=400)
    async with tenant_transaction(request_engine(request), caller.ctx) as conn:
        out: dict[str, Any] = await app.redeem(conn, _issuer(request), tenant_id=caller.ctx.tenant_id or "", principal_id=caller.ctx.principal_id or "",
                                               code=body.pre_authorized_code, tx_code=body.tx_code, proof=proofs[0], now=datetime.now(UTC))  # fmt: skip
    return JSONResponse(
        out, status_code=400 if "error" in out else 200, headers={"Cache-Control": "no-store"}
    )


@router.get("/v1/pass/credentials")
async def inventory(request: Request, caller: CallerDep) -> Response:
    if "pass:credentials.read" not in caller.scope:
        raise ZidError("SCOPE_INSUFFICIENT", "pass:credentials.read is required.", http_status=403)
    async with tenant_transaction(request_engine(request), caller.ctx) as conn:
        items = await app.inventory(conn, caller.ctx.principal_id or "", datetime.now(UTC))
    return JSONResponse({"items": items}, headers={"Cache-Control": "no-store"})


class PresentationRequestIn(BaseModel):
    model_config = ConfigDict(
        extra="forbid"
    )  # no client-stated "verified", issuer or provider override (07.1)
    purpose: str = Field(min_length=2, max_length=80)
    schema_id: str = Field(pattern=r"^[a-z][a-z0-9_.-]{1,63}$")
    required_claims: list[str] = Field(min_length=1, max_length=20)
    optional_claims: list[str] = Field(default_factory=list, max_length=20)
    return_origin: str = Field(min_length=10, max_length=300)
    environment: Literal["sandbox", "production"] = "sandbox"


@router.post("/v1/pass/presentation-requests", status_code=201)
async def create_presentation_request(
    body: PresentationRequestIn, request: Request, caller: CallerDep
) -> Response:
    if "pass:requests.create" not in caller.scope:
        raise ZidError("SCOPE_INSUFFICIENT", "pass:requests.create is required.", http_status=403)
    async with tenant_transaction(request_engine(request), caller.ctx) as conn:
        try:
            out = await rq.create(conn, _issuer(request), tenant_id=caller.ctx.tenant_id or "", client_id=caller.client_id, purpose=body.purpose,
                                  schema_id=body.schema_id, required=body.required_claims, optional=body.optional_claims,
                                  return_origin=body.return_origin, environment=body.environment, now=datetime.now(UTC))  # fmt: skip
        except CredentialError as e:
            raise ZidError(
                e.code, str(e), http_status=403 if e.code == "RP_UNTRUSTED" else 422
            ) from e
    return JSONResponse(out, status_code=201, headers={"Cache-Control": "no-store"})


@router.get("/v1/pass/presentation-requests/{request_id}")
async def view_presentation_request(
    request_id: uuid.UUID, request: Request, caller: CallerDep
) -> Response:
    if "pass:credentials.read" not in caller.scope:
        raise ZidError("SCOPE_INSUFFICIENT", "pass:credentials.read is required.", http_status=403)
    async with tenant_transaction(request_engine(request), caller.ctx) as conn:
        out = await rq.holder_view(
            conn,
            _issuer(request),
            str(request_id),
            caller.ctx.principal_id or "",
            datetime.now(UTC),
        )
    return JSONResponse(out, headers={"Cache-Control": "no-store"})


class DecisionIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    request_digest: str = Field(pattern=r"^[0-9a-f]{64}$")
    decision: Literal["APPROVE", "DECLINE"]
    credential_id: uuid.UUID | None = None
    optional_claims: list[str] = Field(
        default_factory=list, max_length=20
    )  # only what the holder ticked; nothing pre-selected


@router.post("/v1/pass/presentation-requests/{request_id}/decision", status_code=201)
async def decide_presentation_request(
    request_id: uuid.UUID, body: DecisionIn, request: Request, caller: CallerDep
) -> Response:
    if "pass:present" not in caller.scope:
        raise ZidError("SCOPE_INSUFFICIENT", "pass:present is required.", http_status=403)
    async with tenant_transaction(request_engine(request), caller.ctx) as conn:
        try:
            out = await rq.decide(conn, tenant_id=caller.ctx.tenant_id or "", principal_id=caller.ctx.principal_id or "", request_id=str(request_id),
                                  request_digest=body.request_digest, decision=body.decision,
                                  credential_id=str(body.credential_id) if body.credential_id else None, optional_chosen=body.optional_claims,
                                  now=datetime.now(UTC))  # fmt: skip
        except (CredentialError, DisclosureError) as e:
            raise ZidError(
                e.code,
                str(e),
                http_status={
                    "ALREADY_DECIDED": 409,
                    "REQUEST_DIGEST_MISMATCH": 409,
                    "RP_UNTRUSTED": 403,
                }.get(e.code, 422),
            ) from e
    return JSONResponse(out, status_code=201, headers={"Cache-Control": "no-store"})


class ResponseIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    vp_token: str = Field(min_length=20, max_length=20000)
    state: str = Field(min_length=10, max_length=64)


@router.post("/v1/pass/presentations/{request_id}")
async def present(
    request_id: uuid.UUID, body: ResponseIn, request: Request, caller: CallerDep
) -> Response:
    """The request's response_uri (OID4VP direct_post), in the holder's own session."""
    if "pass:present" not in caller.scope:
        raise ZidError("SCOPE_INSUFFICIENT", "pass:present is required.", http_status=403)
    async with tenant_transaction(request_engine(request), caller.ctx) as conn:
        out = await vf.respond(conn, _issuer(request), principal_id=caller.ctx.principal_id or "", request_id=str(request_id), state=body.state,
                               vp_token=body.vp_token, now=datetime.now(UTC))  # fmt: skip
    return JSONResponse(
        out, status_code=200 if out["accepted"] else 400, headers={"Cache-Control": "no-store"}
    )


@router.get("/v1/pass/presentations/{request_id}/result")
async def presentation_result(
    request_id: uuid.UUID, request: Request, caller: CallerDep
) -> Response:
    if "pass:verify" not in caller.scope:
        raise ZidError("SCOPE_INSUFFICIENT", "pass:verify is required.", http_status=403)
    async with tenant_transaction(request_engine(request), caller.ctx) as conn:
        out = await vf.rp_result(
            conn,
            tenant_id=caller.ctx.tenant_id or "",
            client_id=caller.client_id,
            request_id=str(request_id),
        )
    if out is None:
        raise ZidError(
            "RESULT_NOT_FOUND", "No verified presentation for this request.", http_status=404
        )
    return JSONResponse(out, headers={"Cache-Control": "no-store"})


class CredentialActionIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    credential_id: uuid.UUID
    action: Literal[
        "REQUEST_SUSPEND", "REQUEST_REISSUE", "DELETED_LOCALLY"
    ]  # a holder never revokes or reinstates (05.10 item 1)


@router.post("/v1/pass/credential-actions", status_code=201)
async def credential_action(
    body: CredentialActionIn, request: Request, caller: CallerDep
) -> Response:
    if "pass:credential.action" not in caller.scope:
        raise ZidError("SCOPE_INSUFFICIENT", "pass:credential.action is required.", http_status=403)
    async with tenant_transaction(request_engine(request), caller.ctx) as conn:
        try:
            out = await ps.holder_action(conn, tenant_id=caller.ctx.tenant_id or "", principal_id=caller.ctx.principal_id or "",
                                         credential_id=str(body.credential_id), action=body.action, now=datetime.now(UTC))  # fmt: skip
            out["history"] = await ps.history(
                conn, caller.ctx.principal_id or "", str(body.credential_id)
            )
        except CredentialError as e:
            raise ZidError(
                e.code, str(e), http_status=404 if e.code == "CREDENTIAL_NOT_FOUND" else 422
            ) from e
    return JSONResponse(out, status_code=201, headers={"Cache-Control": "no-store"})
