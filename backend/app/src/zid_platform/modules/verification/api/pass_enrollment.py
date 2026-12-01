"""Zoiko iD Pass enrollment (ZID-CP-WF11 05.01, PASS-02). Only the person the case is about; anyone else gets the same 404 as no case.

    POST /v1/pass/enrollment-notice            the notice for this case, schema and format, with its digest (issuer:offers.read)
    POST /v1/pass/enrollments                  the person's ACCEPT or DECLINE on that exact notice     (issuer:offers.read)
    GET  /v1/pass/enrollments/{id}             their record
    POST /v1/pass/enrollments/{id}:withdraw    withdraw an accepted enrollment (not a credential revocation)

The request accepts no biometric, marketing or other consent field: enrollment is its own choice (05.01 item 3).
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, ConfigDict, Field
from zid_db import tenant_transaction
from zid_errors import ZidError

from zid_platform.api_auth import Caller, authenticated_caller, request_engine
from zid_platform.modules.verification.application import idv_case as svc
from zid_platform.modules.verification.application import pass_enrollment as app
from zid_platform.modules.verification.domain.pass_enrollment import EnrollmentError

router = APIRouter(tags=["pass"])
CallerDep = Annotated[Caller, Depends(authenticated_caller)]
_STATUS = {"NOTICE_CHANGED": 409, "NOT_WITHDRAWABLE": 409, "ISSUANCE_NOT_ELIGIBLE": 422}
SCOPE = "issuer:offers.read"


class NoticeIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    case_id: uuid.UUID
    schema_id: str = Field(pattern=r"^[a-z][a-z0-9_.-]{1,63}$")
    format: Literal["SD_JWT_VC", "W3C_VC_JOSE", "MSO_MDOC"] = "SD_JWT_VC"
    locale: str = Field(default="en", pattern=r"^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$", max_length=35)


class DecisionIn(NoticeIn):
    decision: Literal["ACCEPT", "DECLINE"]
    enroll_wallet: bool | None = None  # must be true, sent by the person's own action, to ACCEPT
    notice_digest: str = Field(pattern=r"^[0-9a-f]{64}$")


def _scope(caller: Caller) -> None:
    if SCOPE not in caller.scope:
        raise ZidError("SCOPE_INSUFFICIENT", f"{SCOPE} is required.", http_status=403)


async def _own_case(conn: Any, caller: Caller, case_id: uuid.UUID) -> svc.Case:
    case = await svc.get(conn, str(case_id))
    if case is None or case.applicant != (caller.ctx.principal_id or ""):
        raise ZidError("CASE_NOT_FOUND", "No such case.", http_status=404)
    return case


async def _own_enrollment(conn: Any, caller: Caller, enrollment_id: uuid.UUID) -> dict[str, Any]:
    e = await app.view(conn, str(enrollment_id))
    if e is None or e["subject"] != (caller.ctx.principal_id or ""):
        raise ZidError("ENROLLMENT_NOT_FOUND", "No such enrollment.", http_status=404)
    return e


@router.post("/v1/pass/enrollment-notice")
async def enrollment_notice(body: NoticeIn, request: Request, caller: CallerDep) -> dict[str, Any]:
    _scope(caller)
    async with tenant_transaction(request_engine(request), caller.ctx) as conn:
        case = await _own_case(conn, caller, body.case_id)
        return await app.build_notice(
            conn, case, body.schema_id, body.format, body.locale, datetime.now(UTC)
        )


@router.post("/v1/pass/enrollments", status_code=201)
async def enroll(body: DecisionIn, request: Request, caller: CallerDep) -> dict[str, Any]:
    _scope(caller)
    async with tenant_transaction(request_engine(request), caller.ctx) as conn:
        case = await _own_case(conn, caller, body.case_id)
        try:
            return await app.decide(conn, caller.ctx.tenant_id or "", case, schema_id=body.schema_id, fmt=body.format, locale=body.locale,
                                    decision=body.decision, enroll_wallet=body.enroll_wallet, shown_digest=body.notice_digest,
                                    now=datetime.now(UTC))  # fmt: skip
        except EnrollmentError as e:
            raise ZidError(e.code, e.detail or e.code, http_status=_STATUS.get(e.code, 422)) from e


@router.get("/v1/pass/enrollments/{enrollment_id}")
async def get_enrollment(
    enrollment_id: uuid.UUID, request: Request, caller: CallerDep
) -> dict[str, Any]:
    async with tenant_transaction(request_engine(request), caller.ctx) as conn:
        return await _own_enrollment(conn, caller, enrollment_id)


@router.post("/v1/pass/enrollments/{enrollment_id}:withdraw")
async def withdraw(enrollment_id: uuid.UUID, request: Request, caller: CallerDep) -> dict[str, Any]:
    async with tenant_transaction(request_engine(request), caller.ctx) as conn:
        await _own_enrollment(conn, caller, enrollment_id)
        try:
            return await app.withdraw(conn, str(enrollment_id), datetime.now(UTC))
        except EnrollmentError as e:
            raise ZidError(e.code, e.detail or e.code, http_status=_STATUS.get(e.code, 422)) from e
