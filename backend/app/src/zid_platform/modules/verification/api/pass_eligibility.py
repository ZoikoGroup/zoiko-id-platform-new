"""Zoiko iD Pass eligibility and claim schemas (ZID-CP-WF11 07, PASS-01).

    POST /v1/pass/eligibility                                     can this person's final proofing result produce a Pass offer?   (issuer:offers.read)
    GET  /v1/pass/claim-schemas/{schema_id}                       the approved version of a claim schema
    POST /v1/pass/claim-schemas                                   propose a new version                                            (credential.trust.manage)
    POST /v1/pass/claim-schemas/{schema_id}/versions/{v}/approve  a different person approves it                                  (credential.trust.manage)

Eligibility answers only for the person the case is about; any other caller gets the same 404 as a case that does not exist (no existence leak).
Responses carry reason codes and claim names only: no document data, no date of birth.
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, Query, Request
from pydantic import BaseModel, ConfigDict, Field
from zid_db import tenant_transaction
from zid_errors import ZidError

from zid_platform.api_auth import Caller, authenticated_caller, request_engine
from zid_platform.modules.verification.application import idv_case as svc
from zid_platform.modules.verification.application import pass_eligibility as app
from zid_platform.modules.verification.domain.pass_eligibility import PassSchemaError
from zid_platform.protected import protected_action

router = APIRouter(tags=["pass"])
CallerDep = Annotated[Caller, Depends(authenticated_caller)]
_STATUS = {"SCHEMA_NOT_FOUND": 404, "SCHEMA_NOT_DRAFT": 409, "SECOND_APPROVER_REQUIRED": 403}
_SCHEMA_ID = r"^[a-z][a-z0-9_.-]{1,63}$"


def _fail(e: PassSchemaError) -> ZidError:
    return ZidError(e.code, e.detail or e.code, http_status=_STATUS.get(e.code, 422))


class EligibilityIn(BaseModel):
    model_config = ConfigDict(
        extra="forbid"
    )  # no client-stated "verified", issuer or provider override (07.1)
    case_id: uuid.UUID
    schema_id: str = Field(pattern=_SCHEMA_ID)
    format: Literal["SD_JWT_VC", "W3C_VC_JOSE", "MSO_MDOC"] = "SD_JWT_VC"


class ClaimIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    claim: str = Field(min_length=2, max_length=64)
    required_assertions: list[str] = Field(min_length=1, max_length=10)


class SchemaIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    schema_id: str = Field(pattern=_SCHEMA_ID)
    market: str = Field(pattern=r"^[A-Za-z]{2}$")
    claims: list[ClaimIn] = Field(min_length=1, max_length=20)
    min_grade: str
    allowed_formats: list[str] = Field(min_length=1, max_length=3)
    max_source_age_days: int = Field(ge=1, le=3650)


@router.post("/v1/pass/eligibility")
async def eligibility(body: EligibilityIn, request: Request, caller: CallerDep) -> dict[str, Any]:
    if "issuer:offers.read" not in caller.scope:
        raise ZidError("SCOPE_INSUFFICIENT", "issuer:offers.read is required.", http_status=403)
    async with tenant_transaction(request_engine(request), caller.ctx) as conn:
        case = await svc.get(conn, str(body.case_id))
        if case is None or case.applicant != (caller.ctx.principal_id or ""):
            raise ZidError("CASE_NOT_FOUND", "No such case.", http_status=404)
        return await app.eligibility(conn, case, body.schema_id, body.format, datetime.now(UTC))


@router.get("/v1/pass/claim-schemas")
async def list_schemas(
    request: Request,
    caller: CallerDep,
    market: Annotated[str | None, Query(pattern=r"^[A-Za-z]{2}$")] = None,
    status: Annotated[Literal["APPROVED", "PROPOSED"], Query()] = "APPROVED",
) -> dict[str, Any]:
    """Approved schemas for a market, so the page can offer the one that applies. Schemas waiting for approval are for those who manage trust only."""
    async with tenant_transaction(request_engine(request), caller.ctx) as conn:
        if status == "PROPOSED":
            await protected_action(
                conn, caller, action="credential.trust.manage", resource="pass_claim_schema:list"
            )
        items = await app.list_schemas(
            conn, status=status, market=market.upper() if market else None
        )
    return {"items": items}


@router.get("/v1/pass/claim-schemas/{schema_id}")
async def get_schema(schema_id: str, request: Request, caller: CallerDep) -> dict[str, Any]:
    async with tenant_transaction(request_engine(request), caller.ctx) as conn:
        s = await app.approved_schema(conn, schema_id)
        if s is None:
            raise ZidError("SCHEMA_NOT_FOUND", "No approved version.", http_status=404)
        return app._view(s)


@router.post("/v1/pass/claim-schemas", status_code=201)
async def propose(body: SchemaIn, request: Request, caller: CallerDep) -> dict[str, Any]:
    now = datetime.now(UTC)
    async with tenant_transaction(request_engine(request), caller.ctx) as conn:
        await protected_action(
            conn,
            caller,
            action="credential.trust.manage",
            resource=f"pass_claim_schema:{body.schema_id}",
            now=now,
        )
        try:
            return await app.propose(
                conn, body.model_dump(), actor=caller.ctx.principal_id or "", now=now
            )
        except PassSchemaError as e:
            raise _fail(e) from e


@router.post("/v1/pass/claim-schemas/{schema_id}/versions/{version}/approve")
async def approve(
    schema_id: str, version: int, request: Request, caller: CallerDep
) -> dict[str, Any]:
    now = datetime.now(UTC)
    async with tenant_transaction(request_engine(request), caller.ctx) as conn:
        await protected_action(
            conn,
            caller,
            action="credential.trust.manage",
            resource=f"pass_claim_schema:{schema_id}:{version}",
            now=now,
        )
        try:
            return await app.approve(
                conn, schema_id, version, actor=caller.ctx.principal_id or "", now=now
            )
        except PassSchemaError as e:
            raise _fail(e) from e
