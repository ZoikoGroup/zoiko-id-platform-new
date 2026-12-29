"""Identity checks sent to an operator for a look, operator plane (CR-190).

    GET  /v1/idv/review/queue                          the cases waiting, oldest first, across companies: a case id and the times. Never a name or a photograph.
    GET  /v1/idv/review/cases/{id}                     one case: its facts, and that two photographs exist (the ID and the selfie from the last try); audited
    POST /v1/idv/review/cases/{id}/photos:access       ask to open one photograph with a reason of 10 to 500 characters: a grant for five minutes and three reads; audited
    GET  /v1/idv/review/cases/{id}/photos/{grant}      the photograph, while the grant is the operator's own, unexpired and has reads left
    POST /v1/idv/review/cases/{id}:approve             accept: the person is verified at the reviewed grade (never the automatic one)
    POST /v1/idv/review/cases/{id}:reject              refuse, for one defined reason

The photographs are kept seven days. The platform runs one operator account and its ruling is final: no second person is asked. The ruling is the operator's own recorded act, the face score is never changed,
and every read and every ruling is a protected audit record. The case is worked under its own company's scope; the operator tenant only finds it.
"""

from __future__ import annotations

import base64
import uuid
from datetime import UTC, datetime
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, Path, Query, Request
from pydantic import BaseModel, ConfigDict, Field
from zid_db import in_tenant, tenant_transaction
from zid_errors import ZidError

from zid_platform.api_auth import request_engine
from zid_platform.modules.operator_access.ports import require_operator
from zid_platform.operator_actions import Actions


class _Verification:
    """The verification module's public interface, imported on first use (avoids a dependency cycle at import time)."""

    def __getattr__(self, name: str) -> Any:
        import zid_platform.modules.verification.ports as ports  # noqa: PLR0402

        return getattr(ports, name)


v = _Verification()

CAPABILITY = "idv.review.case"
CasePath = Annotated[uuid.UUID, Path()]
GrantPath = Annotated[uuid.UUID, Path()]
router = APIRouter(tags=["idv-reviews"])
OperatorDep = Annotated[Any, Depends(require_operator)]

actions = Actions(
    namespace=uuid.UUID("5c1d7e42-93a0-4b6e-8f27-d04a1b9c3e68"),
    refused_event="idv.review.refused",
    status={
        "CASE_NOT_FOUND": 404,
        "CASE_CLOSED": 409,
        "REVIEW_NOT_REQUESTED": 409,
        "REVIEWER_IS_THE_APPLICANT": 403,
        "REASON_REQUIRED": 422,
        "CODE_INVALID": 422,
        "MEDIA_NOT_FOUND": 404,
        "MEDIA_EXPIRED": 410,
        "GRANT_INVALID": 403,
        "POLICY_CHANGED_SINCE_OPENED": 409,
        "MARKET_POLICY_NOT_PUBLISHED": 422,
    },
    errors=lambda: (v.CaseError,),
    refused_code="IDV_REVIEW_REFUSED",
    capability_hint="the identity review capability",
)


class AccessIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    kind: Literal["document", "document_back", "selfie"]
    reason: str = Field(min_length=10, max_length=500)


class RejectIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    code: str = Field(pattern=r"^[A-Z][A-Z_]{2,40}$")


async def _tenant_of(conn: Any, case_id: uuid.UUID) -> str:
    tenant = await v.idv_review.locate(conn, str(case_id))
    if tenant is None:
        raise ZidError("CASE_NOT_FOUND", "There is no such case.", http_status=404)
    return str(tenant)


@router.get("/v1/idv/review/queue")
async def queue(
    request: Request,
    op: OperatorDep,
    status: Annotated[Literal["OPEN", "APPROVED", "REJECTED"], Query()] = "OPEN",
) -> dict[str, Any]:
    async with tenant_transaction(request_engine(request), request.state.operator_ctx) as conn:
        await actions.need(conn, op, CAPABILITY, "idv:review-queue")
        return {"items": await v.idv_review.queue(conn, status=status)}


@router.get("/v1/idv/review/cases/{case_id}")
async def case(case_id: CasePath, request: Request, op: OperatorDep) -> dict[str, Any]:
    now = datetime.now(UTC)
    async with tenant_transaction(request_engine(request), request.state.operator_ctx) as conn:
        await actions.need(conn, op, CAPABILITY, f"regulatory:{case_id}")
        tenant = await _tenant_of(conn, case_id)
        try:
            async with in_tenant(conn, tenant):
                detail: dict[str, Any] = await v.idv_review.detail(conn, str(case_id), now=now)
        except v.CaseError as e:
            raise actions.fail(e) from e
        await actions.audit(
            conn, op, event="idv.review.case_viewed", action="read_restricted", target_type="idv_case", target=str(case_id),
            outcome="SUCCESS", now=now, details={"status": detail["review"]["status"]}, once=False,
        )  # fmt: skip
        return detail


@router.post("/v1/idv/review/cases/{case_id}/photos:access", status_code=201)
async def photo_access(
    case_id: CasePath, body: AccessIn, request: Request, op: OperatorDep
) -> dict[str, Any]:
    async def work(conn: Any, now: datetime) -> tuple[dict[str, Any], str, dict[str, Any]]:
        tenant = await _tenant_of(conn, case_id)
        async with in_tenant(conn, tenant):
            grant = await v.idv_review.open_photo(
                conn, tenant, str(case_id), kind=body.kind, reviewer=str(op.principal_id), reason=body.reason, now=now
            )  # fmt: skip
        return grant, str(case_id), {"kind": body.kind, "reason": body.reason.strip()}

    return await actions.act(
        request, op, event="idv.review.photo_opened", action="open_photo", capability=CAPABILITY, target_type="idv_case", target=str(case_id), work=work,
    )  # fmt: skip


@router.get("/v1/idv/review/cases/{case_id}/photos/{grant_id}")
async def photo_read(
    case_id: CasePath, grant_id: GrantPath, request: Request, op: OperatorDep
) -> dict[str, Any]:
    now = datetime.now(UTC)
    async with tenant_transaction(request_engine(request), request.state.operator_ctx) as conn:
        await actions.need(conn, op, CAPABILITY, f"regulatory:{case_id}")
        tenant = await _tenant_of(conn, case_id)
        try:
            async with in_tenant(conn, tenant):
                got = await v.idv_review.read_photo(
                    conn,
                    tenant,
                    str(case_id),
                    str(grant_id),
                    reviewer=str(op.principal_id),
                    now=now,
                )
        except v.CaseError as e:
            raise actions.fail(e) from e
        await actions.audit(
            conn, op, event="idv.review.photo_read", action="read_restricted", target_type="idv_case", target=str(case_id),
            outcome="SUCCESS", now=now, details={"grant": str(grant_id), "reads_left": got["reads_left"]}, once=False,
        )  # fmt: skip
        return {
            "content_type": got["content_type"],
            "image_base64": base64.b64encode(got["content"]).decode("ascii"),
            "reads_left": got["reads_left"],
        }


@router.post("/v1/idv/review/cases/{case_id}:approve")
async def approve(case_id: CasePath, request: Request, op: OperatorDep) -> dict[str, Any]:
    async def work(conn: Any, now: datetime) -> tuple[dict[str, Any], str, dict[str, Any]]:
        tenant = await _tenant_of(conn, case_id)
        async with in_tenant(conn, tenant):
            out = await v.idv_review.approve(
                conn, request.app.state, str(case_id), reviewer=str(op.principal_id), now=now
            )
        return out, str(case_id), {"decision": out["decision"]}

    return await actions.act(
        request, op, event="idv.review.approved", action="approve", capability=CAPABILITY, target_type="idv_case", target=str(case_id), work=work,
    )  # fmt: skip


@router.post("/v1/idv/review/cases/{case_id}:reject")
async def reject(
    case_id: CasePath, body: RejectIn, request: Request, op: OperatorDep
) -> dict[str, Any]:
    async def work(conn: Any, now: datetime) -> tuple[dict[str, Any], str, dict[str, Any]]:
        tenant = await _tenant_of(conn, case_id)
        async with in_tenant(conn, tenant):
            out = await v.idv_review.reject(
                conn, request.app.state, str(case_id), reviewer=str(op.principal_id), code=body.code, now=now
            )  # fmt: skip
        return out, str(case_id), {"decision": out["decision"], "code": body.code}

    return await actions.act(
        request, op, event="idv.review.rejected", action="reject", capability=CAPABILITY, target_type="idv_case", target=str(case_id), work=work,
    )  # fmt: skip
