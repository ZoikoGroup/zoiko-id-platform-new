"""Authority credentials and their verifier (ZID-CP-WF06 10, 10.2; KYB+13, KYB+14).

    POST /v1/authority/credentials                    issue from an approved mandate (the company's own administrator)
    GET  /v1/authority/credentials/{id}/status        the current status, signed, for a relying party to hold within its freshness limit
    POST /v1/authority/verifications                  verify a presented credential for one transaction; predicates and reason codes only

Verification is for a presented credential only: there is no lookup by person, email or registration number (07.10 item 5).
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, ConfigDict, Field
from zid_db import tenant_transaction
from zid_errors import ZidError

from zid_platform.api_auth import Caller, authenticated_caller, request_engine
from zid_platform.modules.organization.application import authority_credentials as ac
from zid_platform.modules.organization.domain.kyb_mandate import MandateError
from zid_platform.protected import protected_action

router = APIRouter(tags=["organization-authority"])
CallerDep = Annotated[Caller, Depends(authenticated_caller)]
_STATUS = {"MANDATE_NOT_FOUND": 404, "SIGNING_UNAVAILABLE": 503}


def _ring(request: Request) -> Any:
    ring = getattr(request.app.state, "authority_credential_ring", None)
    if ring is None:
        raise ZidError(
            "SIGNING_UNAVAILABLE",
            "No key is configured to sign authority credentials.",
            http_status=503,
            retryable=True,
        )
    return ring


class IssueIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    mandate_id: uuid.UUID


class TransactionIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    action: str = Field(min_length=1, max_length=64)
    amount_minor: int | None = Field(default=None, gt=0)
    currency: str | None = Field(default=None, pattern=r"^[A-Z]{3}$")
    resource: str | None = Field(default=None, max_length=200)


class VerifyIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    presentation: str = Field(min_length=10, max_length=20000)
    audience: str = Field(min_length=3, max_length=200)
    nonce: str = Field(min_length=16, max_length=128)
    transaction: TransactionIn
    status_token: str | None = Field(
        default=None, max_length=5000
    )  # a signed status held from earlier (offline check)
    status_max_age_seconds: int = Field(default=3600, ge=60, le=7 * 86400)


@router.post("/v1/authority/credentials", status_code=201)
async def issue(body: IssueIn, request: Request, caller: CallerDep) -> dict[str, Any]:
    ring, now = _ring(request), datetime.now(UTC)
    cell = str(getattr(request.app.state, "cell_id", "cell"))
    async with tenant_transaction(request_engine(request), caller.ctx) as conn:
        await protected_action(
            conn,
            caller,
            action="organization.kyb.mandate.manage",
            resource=f"kyb_mandate:{body.mandate_id}",
            now=now,
        )
        try:
            return await ac.issue(conn, caller.ctx.tenant_id or "", actor=caller.ctx.principal_id or "", mandate_id=str(body.mandate_id),
                                  sign=lambda p, typ: ring.sign(p, typ=typ), key_id=ring.jwks()["keys"][0].get("kid", ""),
                                  issuer=f"urn:zoiko-id:issuer:authority:{cell}", now=now)  # fmt: skip
        except MandateError as e:
            raise ZidError(e.code, e.detail or e.code, http_status=_STATUS.get(e.code, 422)) from e


@router.get("/v1/authority/credentials/{credential_id}/status")
async def credential_status(
    credential_id: uuid.UUID, request: Request, caller: CallerDep
) -> dict[str, Any]:
    ring = _ring(request)
    async with tenant_transaction(request_engine(request), caller.ctx) as conn:
        return await ac.status(
            conn,
            str(credential_id),
            sign=lambda p, typ: ring.sign(p, typ=typ),
            now=datetime.now(UTC),
        )


@router.post("/v1/authority/verifications")
async def verify(body: VerifyIn, request: Request, caller: CallerDep) -> dict[str, Any]:
    ring = _ring(request)
    async with tenant_transaction(request_engine(request), caller.ctx) as conn:
        return await ac.verify(conn, presentation=body.presentation, audience=body.audience, nonce=body.nonce,
                               transaction=body.transaction.model_dump(), status_token=body.status_token,
                               status_max_age=timedelta(seconds=body.status_max_age_seconds),
                               check=lambda token, typ: ring.verify(token, typ=typ)[1], now=datetime.now(UTC))  # fmt: skip
