"""Paying the monthly minimum of an identity-verification plan on Stripe's page. No network: a mock Stripe."""

from __future__ import annotations

import asyncio
from decimal import Decimal
from typing import Any
from urllib.parse import parse_qs

import httpx
import pytest
from zid_platform.modules.commercial.application.adapters import PaymentSetupError, StripeCustomers

CUSTOMER = "cus_ABC123456"
SESSION = "cs_test_plan12345"


def stripe(handler: Any) -> StripeCustomers:
    return StripeCustomers(
        "sk_test_unit", base_url="https://stripe.test", transport=httpx.MockTransport(handler)
    )


def paid(**over: Any) -> dict[str, Any]:
    return {
        "mode": "payment",
        "customer": CUSTOMER,
        "payment_status": "paid",
        "payment_intent": "pi_1",
        "amount_total": 14900,
        "currency": "usd",
        "metadata": {"purpose": "verify_plan", "subscription_id": "sub-1"},
    } | over


def test_the_payment_page_carries_the_plan_and_the_minimum_and_never_a_card() -> None:
    seen: list[httpx.Request] = []

    def handler(req: httpx.Request) -> httpx.Response:
        seen.append(req)
        return httpx.Response(200, json={"id": SESSION, "url": "https://checkout.stripe.test/pay"})

    url, sid = asyncio.run(
        stripe(handler).start_verify_plan_payment(
            customer_ref=CUSTOMER,
            subscription_id="sub-1",
            label="Zoiko iD identity verification Business plan",
            amount=Decimal("149.00"),
            currency="USD",
            success_url="https://c.test/ok?session_id={CHECKOUT_SESSION_ID}",
            cancel_url="https://c.test/no",
        )
    )
    form = {k: v[0] for k, v in parse_qs(seen[0].content.decode()).items()}
    assert (url, sid) == ("https://checkout.stripe.test/pay", SESSION)
    assert form["mode"] == "payment" and form["customer"] == CUSTOMER
    assert form["line_items[0][price_data][unit_amount]"] == "14900"
    assert (
        form["metadata[purpose]"] == "verify_plan" and form["metadata[subscription_id]"] == "sub-1"
    )
    assert not any("card[" in k or "number" in k for k in form)


def test_a_paid_session_of_this_customer_for_a_plan_is_accepted() -> None:
    p = asyncio.run(
        stripe(lambda r: httpx.Response(200, json=paid())).complete_verify_plan_payment(
            session_id=SESSION, customer_ref=CUSTOMER
        )
    )
    assert (p.payment_intent, p.subscription_id, p.amount_minor, p.currency) == (
        "pi_1",
        "sub-1",
        14900,
        "USD",
    )


@pytest.mark.parametrize(
    "over",
    [
        {"payment_status": "unpaid"},
        {"customer": "cus_OTHER"},
        {"mode": "setup"},
        {
            "metadata": {"purpose": "plan_activation", "subscription_id": "sub-1"}
        },  # a platform plan payment is not a verification plan payment
        {"metadata": {"purpose": "verify_plan"}},
        {"payment_intent": None},
    ],
)
def test_anything_else_is_not_a_confirmed_plan_payment(over: dict[str, Any]) -> None:
    with pytest.raises(PaymentSetupError) as e:
        asyncio.run(
            stripe(lambda r: httpx.Response(200, json=paid(**over))).complete_verify_plan_payment(
                session_id=SESSION, customer_ref=CUSTOMER
            )
        )
    assert e.value.code == "PAYMENT_NOT_COMPLETE"


def test_a_session_id_that_is_not_a_stripe_session_is_refused_without_a_call() -> None:
    def handler(req: httpx.Request) -> httpx.Response:
        raise AssertionError("no call expected")

    with pytest.raises(PaymentSetupError) as e:
        asyncio.run(
            stripe(handler).complete_verify_plan_payment(session_id="../x", customer_ref=CUSTOMER)
        )
    assert e.value.code == "SESSION_INVALID"


def test_the_tax_we_calculated_is_its_own_line_on_the_payment_page() -> None:
    seen: list[httpx.Request] = []

    def handler(req: httpx.Request) -> httpx.Response:
        seen.append(req)
        return httpx.Response(200, json={"id": SESSION, "url": "https://checkout.stripe.test/pay"})

    asyncio.run(
        stripe(handler).start_verify_plan_payment(
            customer_ref=CUSTOMER,
            subscription_id="sub-1",
            label="Plan",
            amount=Decimal("119.20"),
            currency="GBP",
            success_url="https://c.test/ok",
            cancel_url="https://c.test/no",
            tax=Decimal("23.84"),
            tax_label="VAT 20%",
        )
    )
    form = {k: v[0] for k, v in parse_qs(seen[0].content.decode()).items()}
    assert (
        form["line_items[1][price_data][unit_amount]"],
        form["line_items[1][price_data][product_data][name]"],
    ) == ("2384", "VAT 20%")
