"""Company-verification case review, operator plane (single-operator review).

    GET  /v1/kyb/review/queue                  the submitted, open company claims across tenants, oldest first: ids, codes and dates only      (kyb.case.review)
    GET  /v1/kyb/review/cases/{id}             one claim as the reviewer needs it: the company asked about, where it stands, the reasons       (kyb.case.review)
    POST /v1/kyb/review/cases/{id}/rulings     the reviewer's ruling, with its rationale                                                        (kyb.case.review)

When a company cannot be checked by the platform alone (no register answered, or the uploaded certificate could not be read), the applicant sends
the claim for review and the operator rules on it. The platform runs one operator account that reviews everything, so one ruling is final: the
two-reviewer rule is not applied here. Nothing else is relaxed: the ruling is signed evidence with the operator's rationale, history is kept, the
operator can never be the person who made the claim, and the read and the ruling are each a protected audit record. The case is worked under its own
tenant's scope; the operator tenant only locates it (a SELECT-only policy that holds for that one read).
"""

from __future__ import annotations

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

CAPABILITY = "kyb.case.review"


class _Kyb:
    """The organization module's public interface, imported on first use (avoids a dependency cycle at import time)."""

    def __getattr__(self, name: str) -> Any:
        import zid_platform.modules.organization.ports as ports  # noqa: PLR0402

        return getattr(ports, name)


kyb = _Kyb()
CasePath = Annotated[uuid.UUID, Path()]
OperatorDep = Annotated[Any, Depends(require_operator)]

router = APIRouter(tags=["kyb-case-review"])

actions = Actions(
    namespace=uuid.UUID("4f0c6a9e-5d2b-4e71-9a38-c1b7e0d25a64"),
    refused_event="kyb.case.review.refused",
    status={
        "CASE_NOT_FOUND": 404,
        "CASE_NOT_IN_REVIEW": 409,
        "CLAIM_CLOSED": 409,
        "REVIEW_OUTCOME_INVALID": 422,
        "RATIONALE_REQUIRED": 422,
        "REVIEWER_IS_REQUESTER": 403,
        "REVIEWER_NOT_INDEPENDENT": 403,
        "ESCALATION_NEEDS_COMPLIANCE": 403,
    },
    errors=lambda: (kyb.KybError,),
    refused_code="KYB_CASE_REVIEW_REFUSED",
    capability_hint="the company case review capability",
)


class KybCaseRulingIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    outcome: Literal["VERIFIED", "REJECTED", "NEEDS_REVIEW"]
    rationale: str = Field(min_length=10, max_length=2000)


def _sign(request: Request) -> Any:
    sign = getattr(request.app.state, "company_evidence_sign", None)
    if sign is None:
        raise ZidError(
            "SIGNING_UNAVAILABLE",
            "No key is configured to sign verification evidence.",
            http_status=503,
            retryable=True,
        )
    return sign


@router.get("/v1/kyb/review/queue")
async def queue(
    request: Request,
    op: OperatorDep,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
) -> dict[str, Any]:
    async with tenant_transaction(request_engine(request), request.state.operator_ctx) as conn:
        await actions.need(conn, op, CAPABILITY, "kyb:queue")
        return {"items": await kyb.kyb_review_queue(conn, limit=limit)}


@router.get("/v1/kyb/review/cases/{case_id}")
async def case(case_id: CasePath, request: Request, op: OperatorDep) -> dict[str, Any]:
    now = datetime.now(UTC)
    async with tenant_transaction(request_engine(request), request.state.operator_ctx) as conn:
        await actions.need(conn, op, CAPABILITY, f"kyb:{case_id}")
        tenant = await kyb.kyb_locate(conn, str(case_id))
        if tenant is None:
            raise ZidError("CASE_NOT_FOUND", "There is no such case.", http_status=404)
        async with in_tenant(conn, tenant):
            view = await kyb.kyb_get_case(conn, tenant, str(case_id), now=now)
        await actions.audit(
            conn, op, event="kyb.case.viewed", action="read", target_type="kyb_case", target=str(case_id),
            outcome="SUCCESS", now=now, details={"status": view.status.value, "version": view.version}, once=False,
        )  # fmt: skip
        return {
            "case_id": view.case_id,
            "status": view.status.value,
            "review_reason": view.review_reason,
            "reasons": list(view.reasons),
            "version": view.version,
            "jurisdiction": view.jurisdiction,
            "registration_number": view.registration_number,
            "legal_name": view.legal_name,
            "submitted_at": view.submitted_at.isoformat() if view.submitted_at else None,
            "closed_reason": view.closed_reason,
        }


@router.post("/v1/kyb/review/cases/{case_id}/rulings")
async def ruling(
    case_id: CasePath, body: KybCaseRulingIn, request: Request, op: OperatorDep
) -> dict[str, Any]:
    sign = _sign(request)

    async def work(conn: Any, now: datetime) -> tuple[dict[str, Any], str, dict[str, Any]]:
        tenant = await kyb.kyb_locate(conn, str(case_id))
        if tenant is None:
            raise kyb.KybError("CASE_NOT_FOUND", str(case_id))
        async with in_tenant(conn, tenant):
            view = await kyb.kyb_review(
                conn,
                tenant,
                str(case_id),
                ruling=kyb.KybReview(
                    str(op.principal_id), kyb.KybStatus(body.outcome), body.rationale
                ),
                routing=kyb.kyb_routing(),
                sign=sign,
                now=now,
                escalation_authorized=True,
                single_reviewer=True,
            )
        return (
            {"case_id": view.case_id, "status": view.status.value, "version": view.version},
            str(case_id),
            {"outcome": body.outcome, "status": view.status.value, "version": view.version},
        )

    return await actions.act(
        request, op, event="kyb.case.ruled", action="rule", capability=CAPABILITY, target_type="kyb_case", target=str(case_id), work=work,
    )  # fmt: skip
