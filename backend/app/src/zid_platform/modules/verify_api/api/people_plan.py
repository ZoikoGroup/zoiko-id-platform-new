"""A company's identity-verification plan, paid up front on Stripe (30 Nov 2026). A signed-in administrator with the billing permissions, behind the PDP.

GET  /v1/verify-api/plan                    the plans on offer at today's prices, the one the company is on, and any waiting for payment      billing.overview.read
GET  /v1/verify-api/plan/standing           this month's spend against the plan, the credit and the checks still left                         billing.overview.read
POST /v1/verify-api/plan/{tier}:purchase    hold the plan for payment and open Stripe for its monthly minimum (changes nothing, charges nothing)   billing.payment.initiate
POST /v1/verify-api/plan:confirm            read the payment back from Stripe and, only if it is exactly the minimum, switch the plan on          billing.payment.initiate

A plan is never switched on by the browser's word: only by a payment Stripe reports as paid, for this company, for this plan, for exactly the minimum.
"""

from __future__ import annotations

from decimal import Decimal
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, ConfigDict, Field
from zid_db import tenant_transaction
from zid_errors import ZidError

from zid_platform.api_auth import Caller, authenticated_caller, request_engine
from zid_platform.modules.commercial.ports import PaymentSetupError, billing_gate, invoicing
from zid_platform.modules.verify_api.application import people_plan_service as svc
from zid_platform.modules.verify_api.domain.model import PartnerError
from zid_platform.protected import protected_action

router = APIRouter(tags=["verify-api"])
CallerDep = Annotated[Caller, Depends(authenticated_caller)]

_STATUS = {
    "PLAN_UNKNOWN": 404,
    "NOT_FOUND": 404,
    "PRICE_CHANGED": 409,
    "ALREADY_ON_PLAN": 409,
    "UNLIMITED_ALREADY_GRANTED": 409,
    "DOWNGRADE_NOT_SELF_SERVE": 409,
    "PLAN_STATE_INVALID": 409,
    "PAYMENT_AMOUNT_MISMATCH": 409,
    "PRICE_NOT_PUBLISHED": 409,
    "MARKET_NOT_PRICED": 409,
    "TAX_NOT_CONFIGURED": 409,
}
_PAYMENT_MESSAGES = {
    "PROVIDER_UNAVAILABLE": "We could not reach the payment provider just now. Nothing was charged or changed; please try again in a moment.",
}


def _fail(e: PartnerError) -> ZidError:
    return ZidError(e.code, e.detail, http_status=_STATUS.get(e.code, 422))


def _payment_error(e: PaymentSetupError) -> ZidError:
    unavailable = e.code == "PROVIDER_UNAVAILABLE"
    return ZidError(
        e.code,
        _PAYMENT_MESSAGES.get(e.code, "The payment provider could not complete this step."),
        http_status=503 if unavailable else 409,
        retryable=unavailable,
        retry_after_ms=3000 if unavailable else None,
    )


def _setup(request: Request) -> Any:
    setup = getattr(request.app.state, "payment_setup", None)
    if setup is None:
        raise ZidError(
            "PAYMENTS_NOT_CONFIGURED",
            "Card payments are not set up on this platform yet.",
            http_status=501,
        )
    return setup


def _origin(request: Request) -> str:
    origin = getattr(request.app.state, "billing_return_origin", None)
    if not origin:
        raise ZidError(
            "PAYMENTS_NOT_CONFIGURED",
            "The billing return address is not configured.",
            http_status=501,
        )
    return str(origin)


class PeoplePlanPurchaseBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    expected_charge: str = Field(max_length=24)
    expected_minimum: str = Field(max_length=24)
    expected_currency: str = Field(min_length=3, max_length=3)
    legal_name: str | None = Field(default=None, max_length=200)
    country: str | None = Field(default=None, max_length=2)


class PeoplePlanConfirmBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    subscription_id: str | None = Field(default=None, max_length=64)
    session_id: str | None = Field(default=None, max_length=200)


@router.get(
    "/v1/verify-api/plan", dependencies=[Depends(billing_gate.permission("billing.overview.read"))]
)
async def plan(request: Request, caller: CallerDep, country: str | None = None) -> dict[str, Any]:
    tenant = caller.ctx.tenant_id or ""
    payable = (
        getattr(request.app.state, "payment_setup", None) is not None
        and getattr(request.app.state, "billing_return_origin", None) is not None
    )
    async with tenant_transaction(request_engine(request), caller.ctx) as conn:
        await protected_action(conn, caller, action="commercial.read", resource="billable:*")
        name, home = await request.app.state.home_company(conn, tenant)
        offer = await svc.offer(conn, tenant, payable=payable, country=home or (country or "")[:2])
        account = await invoicing.account_of_tenant(conn, tenant)
        known = (account or {}).get("country") or home
        return {**offer, "country_known": bool(known), "suggested_legal_name": name}


@router.get(
    "/v1/verify-api/plan/standing",
    dependencies=[Depends(billing_gate.permission("billing.overview.read"))],
)
async def plan_standing(request: Request, caller: CallerDep) -> dict[str, Any]:
    """This month's spend against the plan, the credit left and the checks left. Same permission as the plan itself."""
    tenant = caller.ctx.tenant_id or ""
    async with tenant_transaction(request_engine(request), caller.ctx) as conn:
        await protected_action(conn, caller, action="commercial.read", resource="billable:*")
        return await svc.standing(conn, tenant)


@router.post(
    "/v1/verify-api/plan/{tier}:purchase",
    dependencies=[Depends(billing_gate.permission("billing.payment.initiate"))],
)
async def purchase(
    tier: str, body: PeoplePlanPurchaseBody, request: Request, caller: CallerDep
) -> dict[str, Any]:
    setup = _setup(request)
    origin = _origin(request)
    tenant = caller.ctx.tenant_id or ""
    principal = caller.ctx.principal_id or ""
    async with tenant_transaction(request_engine(request), caller.ctx) as conn:
        await protected_action(
            conn, caller, action="commercial.payment.manage", resource="billable:*"
        )
        _, home = await request.app.state.home_company(conn, tenant)
        try:
            held = await svc.start(
                conn,
                tenant,
                tier,
                expected_charge=body.expected_charge,
                expected_minimum=body.expected_minimum,
                expected_currency=body.expected_currency,
                principal=principal,
                legal_name=body.legal_name,
                country=home or body.country,
            )
        except PartnerError as e:
            raise _fail(e) from e
        account = await invoicing.account_of_tenant(conn, tenant)
        customer = await invoicing.payment_customer(conn, tenant)
    if held["activated"]:  # a plan with no monthly minimum has nothing to pay
        return {"activated": True, "url": None, **held}
    sid = held["subscription"]["subscription_id"]
    try:
        if customer is None and account is not None:
            customer = await setup.create_customer(
                name=account["legal_name"],
                tenant_id=tenant,
                idempotency_key=f"customer-{account['account_id']}",
            )
            async with tenant_transaction(request_engine(request), caller.ctx) as conn:
                await invoicing.set_payment_customer(
                    conn,
                    account["account_id"],
                    provider="stripe",
                    customer_ref=customer,
                    actor=principal,
                )
        if customer is None:
            raise ZidError(
                "NO_PAYMENT_CUSTOMER",
                "Billing is not set up for this company yet. Contact your account manager.",
                http_status=409,
            )
        url, session_id = await setup.start_verify_plan_payment(
            customer_ref=customer,
            subscription_id=sid,
            label=f"Zoiko iD identity verification {held['label']} plan: first month's minimum",
            amount=Decimal(held["amount"]),
            currency=held["currency"],
            tax=Decimal(held["tax_amount"]),
            tax_label=held["tax_label"] or "",
            success_url=f"{origin}/verify-api?verifyplan=paid&sub={sid}&session_id={{CHECKOUT_SESSION_ID}}",
            cancel_url=f"{origin}/verify-api?verifyplan=cancelled",
        )
    except PaymentSetupError as e:
        raise _payment_error(e) from e
    async with tenant_transaction(request_engine(request), caller.ctx) as conn:
        await svc.remember_session(conn, tenant, sid, session_id)
    return {"activated": False, "url": url, **held}


@router.post(
    "/v1/verify-api/plan:confirm",
    dependencies=[Depends(billing_gate.permission("billing.payment.initiate"))],
)
async def confirm(
    body: PeoplePlanConfirmBody, request: Request, caller: CallerDep
) -> dict[str, Any]:
    """Verify at Stripe and switch the plan on. The session is the one just returned, or the one the plan last opened (so a payment made with the browser closed is still found)."""
    setup = _setup(request)
    tenant = caller.ctx.tenant_id or ""
    async with tenant_transaction(request_engine(request), caller.ctx) as conn:
        await protected_action(
            conn, caller, action="commercial.payment.manage", resource="billable:*"
        )
        row = await svc.find(conn, tenant, body.subscription_id)
        if row is None:
            raise ZidError("PLAN_NOT_FOUND", "No plan is waiting for payment.", http_status=404)
        customer = await invoicing.payment_customer(conn, tenant)
    if row["status"] == "ACTIVE":
        return {"activated": True, "subscription": svc.view(row)}
    session_id = body.session_id or row["session_id"]
    if customer is None or not session_id:
        return {
            "activated": False,
            "subscription": svc.view(row),
            "reason": "No payment has been started for this plan yet.",
        }
    try:
        paid = await setup.complete_verify_plan_payment(
            session_id=session_id, customer_ref=customer
        )
    except PaymentSetupError as e:
        if e.code == "PAYMENT_NOT_COMPLETE":
            return {
                "activated": False,
                "subscription": svc.view(row),
                "reason": "Stripe has not confirmed the payment yet.",
            }
        raise _payment_error(e) from e
    if paid.subscription_id != str(row["subscription_id"]):
        raise ZidError(
            "PLAN_MISMATCH", "That payment was made for a different plan.", http_status=409
        )
    async with tenant_transaction(request_engine(request), caller.ctx) as conn:
        try:
            return await svc.activate(
                conn,
                tenant,
                str(row["subscription_id"]),
                payment_ref=paid.payment_intent,
                amount_minor=paid.amount_minor,
                currency=paid.currency,
            )
        except PartnerError as e:
            raise _fail(e) from e
