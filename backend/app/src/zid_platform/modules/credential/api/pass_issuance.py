"""Zoiko iD Pass issuance (ZID-CP-WF11 07, PASS-03). Both routes act for the authenticated person only.

    POST /v1/pass/offers        mint a one-time OID4VCI pre-authorized offer for the person's own accepted enrollment   (issuer:offers.create)
    GET  /v1/pass/credentials   the person's own Pass inventory: issuer, dates, status as of now, binding key, assurance axes (pass:credentials.read)
    POST /v1/pass/credential    redeem it once, with the transaction code and the wallet's key proof (OID4VCI 1.0 errors) (issuer:offers.create)

The wallet gets its c_nonce from the issuer's existing POST /credentials/nonce.
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Request
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel, ConfigDict, Field
from zid_db import tenant_transaction
from zid_errors import ZidError

from zid_platform.api_auth import Caller, authenticated_caller, request_engine
from zid_platform.modules.credential.api.credentials import _issuer
from zid_platform.modules.credential.application import pass_issuer as app
from zid_platform.modules.credential.domain.credentials import CredentialError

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
    return JSONResponse(out, status_code=400 if "error" in out else 200, headers={"Cache-Control": "no-store"})


@router.get("/v1/pass/credentials")
async def inventory(request: Request, caller: CallerDep) -> Response:
    if "pass:credentials.read" not in caller.scope:
        raise ZidError("SCOPE_INSUFFICIENT", "pass:credentials.read is required.", http_status=403)
    async with tenant_transaction(request_engine(request), caller.ctx) as conn:
        items = await app.inventory(conn, caller.ctx.principal_id or "", datetime.now(UTC))
    return JSONResponse({"items": items}, headers={"Cache-Control": "no-store"})
