"""Operator plane: opening production for a Verify API partner (CR-153; ZID-EXT-IDV-001 epic E10, gate G4).

Every route is an operator action behind the operator gate (operator client, operator tenant, fresh AAL-Z3, a live grant):
GET  /operator/verify-api/go-live-requests                  every company's open requests, oldest first
GET  /operator/verify-api/corrections                       corrected results and missed confirmations that need a person (CR-211)
POST /operator/verify-api/corrections/{tenant_id} | :close  enter a correction the platform cannot detect; record what was done and close an item
POST /operator/verify-api/go-live-requests/{id}:review      take it into review (this person cannot then approve it)
POST /operator/verify-api/go-live-requests/{id}:approve     confirm each item and approve; leaves the company's production grant and its digest
POST /operator/verify-api/go-live-requests/{id}:decline     decline, with a reason the company reads
POST /operator/verify-api/grants/{tenant_id}:revoke         emergency stop: end the grant and suspend every production application at once
GET  /operator/verify-api/cases                             every company's open disputes, appeals and erasure requests (CR-159)
POST /operator/verify-api/cases/{id}:review | :resolve | :reject   review, then a DIFFERENT operator resolves (an erasure is carried out) or rejects, with a reason the company reads
GET  /operator/verify-api/prices                            the price list: proposed, approved and rejected prices of a verification's usage facts (CR-161)
POST /operator/verify-api/prices                            propose a price from the first day of a later month
POST /operator/verify-api/prices/{id}:approve | :reject     a DIFFERENT operator approves or rejects it
GET  /operator/verify-api/people-tiers                      the price of each identity-verification plan tier in force, and the history
PUT  /operator/verify-api/people-tiers/{tier}               set a tier's price per verification and monthly minimum (a new row, never an edit)
GET  /operator/verify-api/settlements/{month}               every company's settlement of a month (2026-11)
POST /operator/verify-api/settlements/{month}:run           settle an ended month: charge each company what its checks came to beyond the minimum it paid up front
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, ConfigDict, Field
from zid_db import tenant_transaction
from zid_errors import ZidError

from zid_platform.api_auth import request_engine
from zid_platform.modules.operator_access.ports import has_capability, require_operator
from zid_platform.modules.verify_api.ports import (
    PartnerError,
    case_fail,
    cases_service,
    correction_service,
    go_live_fail,
    go_live_service,
    logo_service,
    operator_scope,
    people_settlement_service,
    people_tier_service,
    pricing_service,
    receipt_service,
    review_service,
    unlimited_service,
    usage_service,
)

router = APIRouter(tags=["verify-api"])
OperatorDep = Annotated[Any, Depends(require_operator)]


class ApproveBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    company_verified: bool = False
    terms_signed: bool = False
    privacy_reviewed: bool = False
    billing_ready: bool = False
    provider_approved: bool = False
    note: str | None = Field(default=None, max_length=1000)


class NoteBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    note: str | None = Field(default=None, max_length=1000)


@router.get("/operator/verify-api/go-live-requests")
async def open_go_live_requests(request: Request, op: OperatorDep) -> dict[str, Any]:
    async with (
        tenant_transaction(request_engine(request), request.state.operator_ctx) as conn,
        operator_scope(conn),
    ):
        return {"items": await go_live_service.operator_open(conn)}


@router.post("/operator/verify-api/go-live-requests/{request_id}:review")
async def review_go_live(
    request_id: uuid.UUID, request: Request, op: OperatorDep
) -> dict[str, Any]:
    async with (
        tenant_transaction(request_engine(request), request.state.operator_ctx) as conn,
        operator_scope(conn),
    ):
        try:
            return await go_live_service.start_review(conn, str(request_id), op.principal_id)
        except PartnerError as e:
            raise go_live_fail(e) from e


@router.post("/operator/verify-api/go-live-requests/{request_id}:approve")
async def approve_go_live(
    request_id: uuid.UUID, body: ApproveBody, request: Request, op: OperatorDep
) -> dict[str, Any]:
    async with (
        tenant_transaction(request_engine(request), request.state.operator_ctx) as conn,
        operator_scope(conn),
    ):
        try:
            return await go_live_service.approve(
                conn,
                str(request_id),
                op.principal_id,
                body.model_dump(exclude={"note"}),
                body.note,
                sign=getattr(request.app.state, "verify_go_live_sign", None),
            )
        except PartnerError as e:
            raise go_live_fail(e) from e


@router.post("/operator/verify-api/go-live-requests/{request_id}:decline")
async def decline_go_live(
    request_id: uuid.UUID, body: NoteBody, request: Request, op: OperatorDep
) -> dict[str, Any]:
    async with (
        tenant_transaction(request_engine(request), request.state.operator_ctx) as conn,
        operator_scope(conn),
    ):
        try:
            return await go_live_service.decline(conn, str(request_id), op.principal_id, body.note)
        except PartnerError as e:
            raise go_live_fail(e) from e


@router.post("/operator/verify-api/grants/{tenant_id}:revoke")
async def revoke_grant(
    tenant_id: uuid.UUID, body: NoteBody, request: Request, op: OperatorDep
) -> dict[str, Any]:
    async with (
        tenant_transaction(request_engine(request), request.state.operator_ctx) as conn,
        operator_scope(conn),
    ):
        try:
            return await go_live_service.revoke(
                conn, str(tenant_id), op.principal_id, body.note or ""
            )
        except PartnerError as e:
            raise go_live_fail(e) from e


@router.get("/operator/verify-api/cases")
async def open_cases(request: Request, op: OperatorDep) -> dict[str, Any]:
    async with (
        tenant_transaction(request_engine(request), request.state.operator_ctx) as conn,
        operator_scope(conn),
    ):
        return {"items": await cases_service.operator_open(conn)}


@router.post("/operator/verify-api/cases/{case_id}:review")
async def review_case(case_id: uuid.UUID, request: Request, op: OperatorDep) -> dict[str, Any]:
    async with (
        tenant_transaction(request_engine(request), request.state.operator_ctx) as conn,
        operator_scope(conn),
    ):
        try:
            return await cases_service.start_review(conn, str(case_id), op.principal_id)
        except PartnerError as e:
            raise case_fail(e) from e


@router.post("/operator/verify-api/cases/{case_id}:resolve")
async def resolve_case(
    case_id: uuid.UUID, body: NoteBody, request: Request, op: OperatorDep
) -> dict[str, Any]:
    async with (
        tenant_transaction(request_engine(request), request.state.operator_ctx) as conn,
        operator_scope(conn),
    ):
        try:
            return await cases_service.resolve(conn, str(case_id), op.principal_id, body.note)
        except PartnerError as e:
            raise case_fail(e) from e


@router.post("/operator/verify-api/cases/{case_id}:reject")
async def reject_case(
    case_id: uuid.UUID, body: NoteBody, request: Request, op: OperatorDep
) -> dict[str, Any]:
    async with (
        tenant_transaction(request_engine(request), request.state.operator_ctx) as conn,
        operator_scope(conn),
    ):
        try:
            return await cases_service.reject(conn, str(case_id), op.principal_id, body.note)
        except PartnerError as e:
            raise case_fail(e) from e


class VerifyPriceBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    meter: str = Field(max_length=40)
    currency: str = Field(max_length=3)
    unit_rate: str = Field(max_length=24)  # a decimal string, never a float
    effective_from: str = Field(max_length=10)


@router.get("/operator/verify-api/prices")
async def list_prices(request: Request, op: OperatorDep) -> dict[str, Any]:
    async with (
        tenant_transaction(request_engine(request), request.state.operator_ctx) as conn,
        operator_scope(conn),
    ):
        return await pricing_service.list_view(conn)


@router.post("/operator/verify-api/prices", status_code=201)
async def propose_price(body: VerifyPriceBody, request: Request, op: OperatorDep) -> dict[str, Any]:
    async with (
        tenant_transaction(request_engine(request), request.state.operator_ctx) as conn,
        operator_scope(conn),
    ):
        try:
            return await pricing_service.propose(conn, op.principal_id, body.model_dump())
        except PartnerError as e:
            raise go_live_fail(e) from e


@router.post("/operator/verify-api/prices/{price_id}:approve")
async def approve_price(
    price_id: uuid.UUID, body: NoteBody, request: Request, op: OperatorDep
) -> dict[str, Any]:
    async with (
        tenant_transaction(request_engine(request), request.state.operator_ctx) as conn,
        operator_scope(conn),
    ):
        try:
            return await pricing_service.approve(conn, str(price_id), op.principal_id, body.note)
        except PartnerError as e:
            raise go_live_fail(e) from e


@router.post("/operator/verify-api/prices/{price_id}:reject")
async def reject_price(
    price_id: uuid.UUID, body: NoteBody, request: Request, op: OperatorDep
) -> dict[str, Any]:
    async with (
        tenant_transaction(request_engine(request), request.state.operator_ctx) as conn,
        operator_scope(conn),
    ):
        try:
            return await pricing_service.reject(conn, str(price_id), op.principal_id, body.note)
        except PartnerError as e:
            raise go_live_fail(e) from e


class VerifyLogoDecisionBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    digest: str = Field(
        min_length=64, max_length=64
    )  # the digest of the image the operator looked at
    note: str | None = Field(default=None, max_length=1000)


@router.get("/operator/verify-api/logos")
async def pending_logos(request: Request, op: OperatorDep) -> dict[str, Any]:
    async with (
        tenant_transaction(request_engine(request), request.state.operator_ctx) as conn,
        operator_scope(conn),
    ):
        return {"items": await logo_service.operator_pending(conn)}


@router.post("/operator/verify-api/logos/{application_id}:approve")
@router.post("/operator/verify-api/logos/{application_id}:reject")
async def decide_logo(
    application_id: uuid.UUID, body: VerifyLogoDecisionBody, request: Request, op: OperatorDep
) -> dict[str, Any]:
    approve = request.url.path.endswith(":approve")
    async with (
        tenant_transaction(request_engine(request), request.state.operator_ctx) as conn,
        operator_scope(conn),
    ):
        try:
            return await logo_service.operator_decide(
                conn, str(application_id), body.digest, approve, op.principal_id, body.note
            )
        except PartnerError as e:
            raise go_live_fail(e) from e


class VerifyHoldBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    reason_code: str | None = Field(default=None, max_length=60)
    note: str | None = Field(default=None, max_length=1000)


@router.get("/operator/verify-api/review-cases")
async def open_review_cases(request: Request, op: OperatorDep) -> dict[str, Any]:
    """Every company's open review cases, soonest due first, with whether a regulatory hold is in force. Case content and evidence are not here."""
    async with (
        tenant_transaction(request_engine(request), request.state.operator_ctx) as conn,
        operator_scope(conn),
    ):
        return {"items": await review_service.operator_open(conn)}


@router.post("/operator/verify-api/review-cases/{case_id}:hold")
async def hold_review_case(
    case_id: str, body: VerifyHoldBody, request: Request, op: OperatorDep
) -> dict[str, Any]:
    """Place a regulatory hold: every change and finality stops on the case, and no company reviewer can lift it."""
    async with (
        tenant_transaction(request_engine(request), request.state.operator_ctx) as conn,
        operator_scope(conn),
    ):
        try:
            return await review_service.place_hold(
                conn, case_id, op.principal_id, body.reason_code or ""
            )
        except PartnerError as e:
            raise go_live_fail(e) from e


@router.post("/operator/verify-api/review-cases/{case_id}:release-hold")
async def release_review_hold(
    case_id: str, body: VerifyHoldBody, request: Request, op: OperatorDep
) -> dict[str, Any]:
    """A DIFFERENT operator from the one who placed the hold releases it, with a reason."""
    async with (
        tenant_transaction(request_engine(request), request.state.operator_ctx) as conn,
        operator_scope(conn),
    ):
        try:
            return await review_service.release_hold(conn, case_id, op.principal_id, body.note)
        except PartnerError as e:
            raise go_live_fail(e) from e


class TierPriceBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    charge: str = Field(max_length=24)  # a decimal string, never a float
    minimum_monthly: str = Field(max_length=24)
    currency: str | None = Field(default=None, max_length=3)
    market: str | None = Field(default=None, max_length=2)
    note: str | None = Field(default=None, max_length=500)


@router.get("/operator/verify-api/people-tiers")
async def list_people_tiers(
    request: Request, op: OperatorDep, market: str = "US"
) -> dict[str, Any]:
    async with (
        tenant_transaction(request_engine(request), request.state.operator_ctx) as conn,
        operator_scope(conn),
    ):
        try:
            return await people_tier_service.view(conn, market)
        except PartnerError as e:
            raise go_live_fail(e) from e


@router.put("/operator/verify-api/people-tiers/{tier}")
async def set_people_tier(
    tier: str, body: TierPriceBody, request: Request, op: OperatorDep
) -> dict[str, Any]:
    async with (
        tenant_transaction(request_engine(request), request.state.operator_ctx) as conn,
        operator_scope(conn),
    ):
        try:
            return await people_tier_service.set_price(
                conn, op.principal_id, tier, body.model_dump()
            )
        except PartnerError as e:
            raise go_live_fail(e) from e


@router.get("/operator/verify-api/settlements/{month}")
async def settlements_of_month(month: str, request: Request, op: OperatorDep) -> dict[str, Any]:
    async with (
        tenant_transaction(request_engine(request), request.state.operator_ctx) as conn,
        operator_scope(conn),
    ):
        try:
            return await people_settlement_service.month_view(
                conn, usage_service.check_month(month)
            )
        except PartnerError as e:
            raise go_live_fail(e) from e


@router.post("/operator/verify-api/settlements/{month}:run")
async def run_settlement(month: str, request: Request, op: OperatorDep) -> dict[str, Any]:
    """Money moves here, so it needs the same approved, unexpired billing capability as collecting an invoice. A month already settled is skipped; a failed charge is tried again."""
    payments = getattr(request.app.state, "payment_port", None)
    if payments is None:
        raise ZidError(
            "PAYMENT_NOT_CONFIGURED",
            "No payment processor is configured in this cell.",
            http_status=503,
        )
    now = datetime.now(UTC)
    async with (
        tenant_transaction(request_engine(request), request.state.operator_ctx) as conn,
        operator_scope(conn),
    ):
        if not await has_capability(
            conn, op.principal_id, "commercial.billing.manage", None, "verify_settlement:*", now
        ):
            raise ZidError(
                "OPERATOR_CAPABILITY_REQUIRED",
                "This needs an approved, unexpired commercial.billing.manage grant.",
                http_status=403,
            )
        try:
            first = people_settlement_service.check_month(month, now)
            return await people_settlement_service.run_month(
                conn, first, payments=payments, operator=op.principal_id, now=now
            )
        except PartnerError as e:
            raise go_live_fail(e) from e


class UnlimitedGrantBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    reason: str = Field(max_length=500)


class UnlimitedRevokeBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    reason: str = Field(max_length=500)


async def _may_grant(conn: Any, operator: str) -> None:
    """Giving or taking away free use is a money decision: it needs the same approved, unexpired billing capability as settling a month."""
    if not await has_capability(
        conn, operator, "commercial.billing.manage", None, "verify_unlimited:*", datetime.now(UTC)
    ):
        raise ZidError(
            "OPERATOR_CAPABILITY_REQUIRED",
            "This needs an approved, unexpired commercial.billing.manage grant.",
            http_status=403,
        )


@router.get("/operator/verify-api/companies")
async def verified_companies(request: Request, op: OperatorDep) -> dict[str, Any]:
    """Companies whose company verification is complete, with their unlimited access and this month's checks (CR-210)."""
    async with (
        tenant_transaction(request_engine(request), request.state.operator_ctx) as conn,
        operator_scope(conn),
    ):
        await _may_grant(conn, op.principal_id)
        return {"items": await unlimited_service.operator_list(conn)}


@router.post("/operator/verify-api/unlimited/{tenant_id}:grant", status_code=201)
async def grant_unlimited(
    tenant_id: uuid.UUID, body: UnlimitedGrantBody, request: Request, op: OperatorDep
) -> dict[str, Any]:
    async with (
        tenant_transaction(request_engine(request), request.state.operator_ctx) as conn,
        operator_scope(conn),
    ):
        await _may_grant(conn, op.principal_id)
        try:
            return await unlimited_service.grant(
                conn,
                str(tenant_id),
                op.principal_id,
                reason=body.reason,
            )
        except PartnerError as e:
            raise go_live_fail(e) from e


@router.post("/operator/verify-api/unlimited/{tenant_id}:revoke")
async def revoke_unlimited(
    tenant_id: uuid.UUID, body: UnlimitedRevokeBody, request: Request, op: OperatorDep
) -> dict[str, Any]:
    async with (
        tenant_transaction(request_engine(request), request.state.operator_ctx) as conn,
        operator_scope(conn),
    ):
        await _may_grant(conn, op.principal_id)
        try:
            return await unlimited_service.revoke(
                conn, str(tenant_id), op.principal_id, body.reason
            )
        except PartnerError as e:
            raise go_live_fail(e) from e


@router.get("/operator/verify-api/unlimited/{tenant_id}/usage")
async def unlimited_usage(
    tenant_id: uuid.UUID, request: Request, op: OperatorDep
) -> dict[str, Any]:
    """What a company with unlimited access has used over the last twelve months (CR-210)."""
    async with (
        tenant_transaction(request_engine(request), request.state.operator_ctx) as conn,
        operator_scope(conn),
    ):
        await _may_grant(conn, op.principal_id)
        try:
            return await unlimited_service.usage(conn, str(tenant_id))
        except PartnerError as e:
            raise go_live_fail(e) from e


class ReceiptRequirementBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    confirm_within_hours: int = Field(ge=1, le=2160)
    contract_ref: str = Field(min_length=3, max_length=200)


@router.put("/operator/verify-api/applications/{tenant_id}/{application_id}/receipt-requirement")
async def set_receipt_requirement(
    tenant_id: uuid.UUID,
    application_id: uuid.UUID,
    body: ReceiptRequirementBody,
    request: Request,
    op: OperatorDep,
) -> dict[str, Any]:
    """Record that this company agreed to confirm which decision it applied, by when, under which contract (addendum A02)."""
    async with (
        tenant_transaction(request_engine(request), request.state.operator_ctx) as conn,
        operator_scope(conn),
    ):
        try:
            return await receipt_service.require(
                conn,
                tenant_id=str(tenant_id),
                application_id=str(application_id),
                hours=body.confirm_within_hours,
                contract_ref=body.contract_ref,
                set_by=op.principal_id,
            )
        except PartnerError as e:
            raise go_live_fail(e) from e


@router.get("/operator/verify-api/applications/{tenant_id}/{application_id}/receipts-overdue")
async def overdue_receipts(
    tenant_id: uuid.UUID, application_id: uuid.UUID, request: Request, op: OperatorDep
) -> dict[str, Any]:
    """Partner operations: decisions whose confirmation is past its agreed deadline."""
    async with (
        tenant_transaction(request_engine(request), request.state.operator_ctx) as conn,
        operator_scope(conn),
    ):
        return await receipt_service.overdue(conn, str(tenant_id), str(application_id))


class CorrectionBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    kind: str = Field(max_length=20)
    reference: str = Field(min_length=1, max_length=200)
    what: str = Field(min_length=3, max_length=500)


class CorrectionCloseBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    kind: str = Field(max_length=20)
    reference: str = Field(min_length=1, max_length=200)
    revision: int = Field(ge=1)
    resolution: str = Field(min_length=10, max_length=1000)


@router.get("/operator/verify-api/corrections")
async def list_corrections(
    request: Request, op: OperatorDep, sandbox: bool = False
) -> dict[str, Any]:
    async with (
        tenant_transaction(request_engine(request), request.state.operator_ctx) as conn,
        operator_scope(conn),
    ):
        return await correction_service.work_list(conn, sandbox=sandbox)


@router.post("/operator/verify-api/corrections/{tenant_id}", status_code=201)
async def add_correction(
    tenant_id: uuid.UUID, body: CorrectionBody, request: Request, op: OperatorDep
) -> dict[str, Any]:
    async with (
        tenant_transaction(request_engine(request), request.state.operator_ctx) as conn,
        operator_scope(conn),
    ):
        try:
            return await correction_service.add(
                conn,
                tenant_id=str(tenant_id),
                kind=body.kind,
                reference=body.reference,
                what=body.what,
                operator=op.principal_id,
            )
        except PartnerError as e:
            raise go_live_fail(e) from e


@router.post("/operator/verify-api/corrections/{tenant_id}:close")
async def close_correction(
    tenant_id: uuid.UUID, body: CorrectionCloseBody, request: Request, op: OperatorDep
) -> dict[str, Any]:
    async with (
        tenant_transaction(request_engine(request), request.state.operator_ctx) as conn,
        operator_scope(conn),
    ):
        try:
            return await correction_service.close(
                conn,
                tenant_id=str(tenant_id),
                kind=body.kind,
                reference=body.reference,
                revision=body.revision,
                resolution=body.resolution,
                operator=op.principal_id,
            )
        except PartnerError as e:
            raise go_live_fail(e) from e
