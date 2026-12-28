"""Public interface of the commercial module. Other modules import ONLY this.

- `entitled(conn, capability, used=, quantity=, enforcement=)`: the explicit entitlement decision.
- `record_identity_merge(...)`: a merged person counts once as MAH; whoever merges principals calls it.
- `record_billable(conn, tenant_id=, meter=, key=, ...)`: write one billable event inside the operation that
  earns it (never raises; CR-025). `record_active_human(...)` counts a monthly active human once.
- `require_entitlement(...)`: the same, raising `ENTITLEMENT_REQUIRED` (HTTP 402) when the paid extra is
  refused in `enforce` mode. Only paid-extra creation paths call it; security paths never do (CR-024).
- `run_rating(...)` rates a frozen month (CR-026); `latest_rating(...)` reads the computed run.
- The operator plane uses the catalogue and ledger stores, window freezing and the event helpers below.
"""

from __future__ import annotations

from collections.abc import Awaitable, Callable

from sqlalchemy.ext.asyncio import AsyncConnection
from zid_errors import ErrorDetail, ZidError

from zid_platform.modules.commercial.application import (
    account_restrictions,
    billing_gate,
    market_gate,
    pricing_governance,
    profitability_service,
    usage_reservations,
)
from zid_platform.modules.commercial.application import activation_service as activations
from zid_platform.modules.commercial.application import assurance_service as assurance
from zid_platform.modules.commercial.application import budget_service as budgets
from zid_platform.modules.commercial.application import commitment_service as commitments
from zid_platform.modules.commercial.application import dispute_service as disputes
from zid_platform.modules.commercial.application import eligibility_service as eligibility
from zid_platform.modules.commercial.application import finance_service as finance
from zid_platform.modules.commercial.application import invoicing_service as invoicing
from zid_platform.modules.commercial.application import orders_service as orders
from zid_platform.modules.commercial.application import plan_offer_service as plan_offers
from zid_platform.modules.commercial.application import plan_request_service as plan_requests
from zid_platform.modules.commercial.application import recon_service as recon
from zid_platform.modules.commercial.application import refund_service as refunds
from zid_platform.modules.commercial.application import service_request_service as service_requests
from zid_platform.modules.commercial.application import vendor_service as vendors
from zid_platform.modules.commercial.application.adapters import (
    FallbackTax,
    NoTaxConfigured,
    OnlinePayment,
    PaymentMethodSummary,
    PaymentPort,
    PaymentResult,
    PaymentSetupError,
    RateTableTax,
    RecordingPayments,
    RecordingRefunds,
    RefundPort,
    StripeCustomers,
    StripePayments,
    StripeRefunds,
    StripeTax,
    TaxLine,
    TaxPort,
    to_minor_units,
)
from zid_platform.modules.commercial.application.change_log import log_change, verify_change_log
from zid_platform.modules.commercial.application.entitlement_resolver import (
    decide as decide_feature_entitlement,
)
from zid_platform.modules.commercial.application.entitlement_resolver import require_feature
from zid_platform.modules.commercial.application.events import (
    billable_event_adjusted,
    entitlement_changed,
    meter_window_frozen,
)
from zid_platform.modules.commercial.application.plan_offer_service import OfferError
from zid_platform.modules.commercial.application.rating_service import latest as latest_rating
from zid_platform.modules.commercial.application.rating_service import run as run_rating
from zid_platform.modules.commercial.application.recorder import (
    configure as configure_ledger,
)
from zid_platform.modules.commercial.application.recorder import (
    credential_usage_sink,
    freeze_month,
    idv_usage_sink,
    ledger_summary,
    reconcile,
    record_active_human,
    record_identity_merge,
    screening_usage_sink,
)
from zid_platform.modules.commercial.application.recorder import record as record_billable
from zid_platform.modules.commercial.application.service import entitled
from zid_platform.modules.commercial.application.service_request_service import ServiceRequestError
from zid_platform.modules.commercial.application.stripe_webhook_service import (
    open_refund as open_payment_refund,
)
from zid_platform.modules.commercial.application.stripe_webhook_service import (
    resolve_event as resolve_payment_event,
)
from zid_platform.modules.commercial.application.stripe_webhook_service import (
    review_queue as payment_event_queue,
)
from zid_platform.modules.commercial.application.transfer_gate import plan_aware_transfer_gate
from zid_platform.modules.commercial.domain import family_rates as family_rates_model
from zid_platform.modules.commercial.domain import family_text as family_text_model
from zid_platform.modules.commercial.domain import market_matrix as market_matrix_model
from zid_platform.modules.commercial.domain import partner as partner_model
from zid_platform.modules.commercial.domain import rate_directive as rate_directive_rules
from zid_platform.modules.commercial.domain import recon_import
from zid_platform.modules.commercial.domain.billable import (
    METERS,
    BillableError,
    key_auth,
    key_credential_check,
    key_credential_sensitive_check,
    key_decision,
    key_m2m,
    key_screen_check,
    key_screen_period,
    key_vc_issued,
    key_vc_presented,
    key_verify_check_complete,
    key_verify_session_start,
    next_month,
    window_month,
)
from zid_platform.modules.commercial.domain.catalogue import (
    PLAN_CODES,
    CommercialError,
    Enforcement,
    Entitlement,
)
from zid_platform.modules.commercial.domain.commitment import CommitmentError
from zid_platform.modules.commercial.domain.finance import FinanceError
from zid_platform.modules.commercial.domain.finance import Kind as FinanceKind
from zid_platform.modules.commercial.domain.invoicing import (
    METERED_EXTRAS,
    NEW_ENTITIES,
    InvoicingError,
    verify_chain,
)
from zid_platform.modules.commercial.domain.orders import OrderError, QuoteLine
from zid_platform.modules.commercial.domain.payment_ops import OpsError
from zid_platform.modules.commercial.domain.plan_requests import PlanRequestError
from zid_platform.modules.commercial.domain.rating import MINOR_UNITS, Credit, RatingError
from zid_platform.modules.commercial.domain.vendor import VendorError
from zid_platform.modules.commercial.infrastructure import (
    bank_statement,
    billable_store,
    catalogue_store,
    enforcement_store,
    family_rate_store,
    family_text_store,
    fx_store,
    lead_store,
    market_matrix_store,
    notice_store,
    partner_store,
    purchase_order_store,
    refusal_store,
    rollout_store,
    sku_usage_store,
    solution_store,
)
from zid_platform.modules.commercial.infrastructure.family_registry import family_registry
from zid_platform.modules.commercial.infrastructure.finance_config import finance_policy
from zid_platform.modules.commercial.infrastructure.plan_request_store import operator_scope
from zid_platform.modules.commercial.infrastructure.rate_directive_config import (
    directive_book,
    directive_markets,
    directive_skus,
)

record_vendor_check = vendors.record_check
tenant_vendor_cost = vendors.tenant_cost_since
require_not_restricted = account_restrictions.require_not_restricted
configure_billing_gate = billing_gate.configure
configure_commitment_authority = commitments.configure_authority
configure_org_state = eligibility.configure_org_state


async def require_entitlement(
    conn: AsyncConnection,
    capability: str,
    *,
    used: int | None = None,
    quantity: int = 1,
    enforcement: Enforcement = "shadow",
) -> Entitlement:
    result = await entitled(conn, capability, used=used, quantity=quantity, enforcement=enforcement)
    if not result.allowed:
        at_the_limit = result.reason == "QUOTA_EXHAUSTED" and result.limit
        raise ZidError(
            "ENTITLEMENT_REQUIRED",
            f"Your plan allows {result.limit} of these. Switch one off, or change plan."
            if at_the_limit
            else f"Your plan does not include this ({result.reason}). Contact your account manager to change plan.",
            http_status=402,
            details=[
                ErrorDetail(field=capability, issue=str(result.reason)),
                ErrorDetail(field="plan", issue=result.plan_code),
            ],
        )
    return result


def plan_throughput_status() -> str:
    """CONFIRMED, or ENGINEERING_DEFAULT while Commercial & Finance have not signed the request-allowance multipliers off."""
    from zid_platform.modules.commercial.infrastructure.bands import (
        plan_throughput_status as status,
    )

    return status()


def agent_run_limits_status() -> str:
    """CONFIRMED, or ENGINEERING_DEFAULT while Commercial & Finance have not signed the per-plan agent run limits off."""
    from zid_platform.modules.commercial.infrastructure.bands import (
        agent_run_limits_status as status,
    )

    return status()


async def agent_run_plan_limits(
    conn: AsyncConnection, *, enforcement: Enforcement = "shadow"
) -> tuple[str, dict[str, int], bool]:
    """(plan code, the plan's limits on the access readiness agent, whether they count now); see `agent-run-limits.yaml`."""
    from zid_platform.modules.commercial.application.service import agent_run_plan_limits as limits

    return await limits(conn, enforcement=enforcement)


async def plan_request_limit(conn: AsyncConnection, base: int) -> int:
    """The company's request allowance per minute from its plan (0 = unlimited); see `plan-throughput.yaml`."""
    from zid_platform.modules.commercial.application.service import request_limit

    return await request_limit(conn, base)


_enforce_new_companies = False


def configure_new_company_enforcement(on: bool) -> None:
    global _enforce_new_companies
    _enforce_new_companies = on


async def enforce_new_company(conn: AsyncConnection, tenant_id: str, *, actor: str) -> None:
    """Where the deployment asks for it (PE-3), a company starts with its plan limits applied. The operator can set it back, as for any company.
    `conn` is scoped to the new company."""
    if not _enforce_new_companies:
        return
    from zid_platform.modules.commercial.infrastructure import enforcement_store
    from zid_platform.modules.commercial.infrastructure.plan_request_store import operator_scope

    async with operator_scope(conn):
        await enforcement_store.write(
            conn,
            tenant_id,
            mode="ENFORCE",
            reason="New company: plan limits apply from the start.",
            actor=actor,
        )


# Each module that has production applications says how many the company (the connection's row-level scope) holds. It registers itself, so commercial reads nobody's tables and no module depends on another.
_production_counters: dict[str, Callable[[AsyncConnection], Awaitable[int]]] = {}


def register_production_counter(
    name: str, count: Callable[[AsyncConnection], Awaitable[int]]
) -> None:
    _production_counters[name] = count


async def require_production_environment(
    conn: AsyncConnection, *, enforcement: Enforcement = "shadow"
) -> None:
    """The plan's number of production applications, of every kind together: one more is refused (402) when the plan is full and enforcement is on."""
    from zid_platform.modules.commercial.application.service import production_environments_check

    used = 0
    for count in _production_counters.values():
        used += await count(conn)
    allowed, plan, limit = await production_environments_check(
        conn, used=used, enforcement=enforcement
    )
    if not allowed:
        raise ZidError(
            "ENTITLEMENT_REQUIRED",
            f"Your plan allows {limit} production application{'' if limit == 1 else 's'}. Retire one, or contact your account manager to change plan.",
            http_status=402,
            details=[
                ErrorDetail(field="production_environments", issue="PLAN_LIMIT"),
                ErrorDetail(field="plan", issue=plan),
            ],
        )


async def has_paid_plan(conn: AsyncConnection) -> bool:
    """Does this company (the connection's row-level scope) hold an ACTIVE plan that costs money and came from an order that was not a free pilot? The free Developer plan, no plan and a pilot all
    answer False. An entitlement from an order is set only once the order is activated, and a plan with a monthly fee waits for its first payment when the order is activated with payment required
    (CR-062), so an active, non-pilot, fee-bearing order entitlement is the record that the plan was bought. It is read only: this never grants or changes a plan."""
    from sqlalchemy import text

    row = await conn.execute(
        text(
            "SELECT 1 FROM commercial.entitlement e "
            "JOIN commercial.plan p ON p.plan_code = e.plan_code "
            "JOIN commercial.sales_order o ON o.order_id = e.source_order_id "
            "WHERE e.state = 'ACTIVE' AND p.platform_fee > 0 AND NOT o.pilot LIMIT 1"
        )
    )
    return row.first() is not None


from zid_platform.modules.commercial.application import tax_register
from zid_platform.modules.commercial.domain.rate_directive import market_of

__all__ = [
    "METERED_EXTRAS",
    "METERS",
    "MINOR_UNITS",
    "NEW_ENTITIES",
    "PLAN_CODES",
    "BillableError",
    "CommercialError",
    "CommitmentError",
    "Credit",
    "Enforcement",
    "Entitlement",
    "FallbackTax",
    "FinanceError",
    "FinanceKind",
    "InvoicingError",
    "NoTaxConfigured",
    "OfferError",
    "OnlinePayment",
    "OpsError",
    "OrderError",
    "PaymentMethodSummary",
    "PaymentPort",
    "PaymentResult",
    "PaymentSetupError",
    "PlanRequestError",
    "QuoteLine",
    "RateTableTax",
    "RatingError",
    "RecordingPayments",
    "RecordingRefunds",
    "RefundPort",
    "ServiceRequestError",
    "StripeCustomers",
    "StripePayments",
    "StripeRefunds",
    "StripeTax",
    "TaxLine",
    "TaxPort",
    "VendorError",
    "activations",
    "assurance",
    "bank_statement",
    "billable_event_adjusted",
    "billable_store",
    "billing_gate",
    "budgets",
    "catalogue_store",
    "commitments",
    "configure_billing_gate",
    "configure_commitment_authority",
    "configure_ledger",
    "configure_new_company_enforcement",
    "configure_org_state",
    "credential_usage_sink",
    "decide_feature_entitlement",
    "directive_book",
    "directive_markets",
    "directive_skus",
    "disputes",
    "eligibility",
    "enforce_new_company",
    "enforcement_store",
    "entitled",
    "entitlement_changed",
    "family_rate_store",
    "family_rates_model",
    "family_registry",
    "family_text_model",
    "family_text_store",
    "finance",
    "finance_policy",
    "freeze_month",
    "fx_store",
    "has_paid_plan",
    "idv_usage_sink",
    "invoicing",
    "key_auth",
    "key_credential_check",
    "key_credential_sensitive_check",
    "key_decision",
    "key_m2m",
    "key_screen_check",
    "key_screen_period",
    "key_vc_issued",
    "key_vc_presented",
    "key_verify_check_complete",
    "key_verify_session_start",
    "latest_rating",
    "lead_store",
    "ledger_summary",
    "log_change",
    "market_gate",
    "market_matrix_model",
    "market_matrix_store",
    "market_of",
    "meter_window_frozen",
    "next_month",
    "notice_store",
    "open_payment_refund",
    "operator_scope",
    "orders",
    "partner_model",
    "partner_store",
    "payment_event_queue",
    "plan_aware_transfer_gate",
    "plan_offers",
    "plan_request_limit",
    "plan_requests",
    "plan_throughput_status",
    "pricing_governance",
    "profitability_service",
    "purchase_order_store",
    "rate_directive_rules",
    "recon",
    "recon_import",
    "reconcile",
    "record_active_human",
    "record_billable",
    "record_identity_merge",
    "record_vendor_check",
    "refunds",
    "refusal_store",
    "require_entitlement",
    "require_feature",
    "require_not_restricted",
    "require_production_environment",
    "resolve_payment_event",
    "rollout_store",
    "run_rating",
    "screening_usage_sink",
    "service_requests",
    "sku_usage_store",
    "solution_store",
    "tax_register",
    "tenant_vendor_cost",
    "to_minor_units",
    "usage_reservations",
    "vendors",
    "verify_chain",
    "verify_change_log",
    "window_month",
]
