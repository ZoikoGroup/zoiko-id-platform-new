"""A company chooses an identity-verification plan and pays its monthly minimum (verify_api_0022), against the real database.

The price comes from the operator-set tier price; a price the buyer did not review is refused; a second press reuses the plan that is waiting; the plan switches on only for a payment of
exactly the minimum; the row keeps the price it was chosen at; and a company sees only its own plans.
"""

from __future__ import annotations

import asyncio
import uuid
from decimal import Decimal
from typing import Any

import pytest
from conftest import ctx, engine
from zid_db import tenant_transaction
from zid_platform.modules.commercial.ports import operator_scope as commercial_scope
from zid_platform.modules.commercial.ports import tax_register, to_minor_units
from zid_platform.modules.verify_api.application import people_plan_service as plans
from zid_platform.modules.verify_api.application import people_tier_service as tiers
from zid_platform.modules.verify_api.domain.model import PartnerError
from zid_platform.modules.verify_api.infrastructure.go_live_store import operator_scope

OPERATOR = str(uuid.uuid4())


def uid() -> str:
    return str(uuid.uuid4())


def run(url: str, work: Any) -> Any:
    async def go() -> Any:
        async with engine(url) as eng:
            return await work(eng)

    return asyncio.run(go())


async def start(c: Any, tenant: str, tier: str, p: dict[str, Any], **kw: Any) -> dict[str, Any]:
    return await plans.start(
        c,
        tenant,
        tier,
        expected_charge=kw.get("charge", p["charge"]),
        expected_minimum=kw.get("minimum", p["minimum_monthly"]),
        expected_currency="USD",
        principal=kw.get("principal", uid()),
        legal_name=kw.get("legal_name", "Acme Ltd"),
        country="US",
    )


def price_of(offer: dict[str, Any], tier: str) -> dict[str, Any]:
    return next(p for p in offer["plans"] if p["tier"] == tier)


@pytest.fixture(autouse=True)
def us_tax_is_zero(rt_url: str) -> None:
    """These rules are about prices: the US buyer's rate is entered as zero. Tax has its own test."""

    async def work(eng: Any) -> None:
        async with eng.begin() as c, commercial_scope(c):
            await tax_register.set_rate(
                c, OPERATOR, "US", {"tax_name": "Sales tax", "percent": "0"}
            )

    run(rt_url, work)


def test_a_plan_is_chosen_held_paid_and_switched_on_only_for_the_exact_minimum(rt_url: str) -> None:
    tenant, buyer = uid(), uid()

    async def work(eng: Any) -> None:
        async with tenant_transaction(eng, ctx(tenant)) as c:
            offer = await plans.offer(c, tenant, payable=True, country="US")
            assert [p["tier"] for p in offer["plans"]] == ["essentials", "business", "advanced"]
            assert (
                offer["active"] is None
                and offer["needs_billing_details"] is True
                and offer["purchase_enabled"] is True
            )
            biz = price_of(offer, "business")

        async with tenant_transaction(
            eng, ctx(tenant)
        ) as c:  # a price the buyer did not review is refused
            with pytest.raises(PartnerError) as e:
                await start(c, tenant, "business", biz, charge="0.01")
            assert e.value.code == "PRICE_CHANGED"
            with pytest.raises(
                PartnerError
            ) as e:  # a company with no billing account must say who the invoice is for
                await start(c, tenant, "business", biz, legal_name="")
            assert e.value.code == "BILLING_DETAILS_REQUIRED"
            with pytest.raises(PartnerError) as e:
                await start(c, tenant, "enterprise", biz)
            assert e.value.code == "PLAN_UNKNOWN"

        async with tenant_transaction(eng, ctx(tenant)) as c:
            held = await start(c, tenant, "business", biz, principal=buyer)
            assert (
                held["amount"] == biz["minimum_monthly"]
                and held["currency"] == "USD"
                and held["activated"] is False
            )
            sid = held["subscription"]["subscription_id"]
            assert held["subscription"]["status"] == "PENDING_PAYMENT"
            again = await start(
                c, tenant, "business", biz, principal=buyer
            )  # a second press reuses it
            assert again["subscription"]["subscription_id"] == sid

        async with tenant_transaction(
            eng, ctx(tenant)
        ) as c:  # nothing is on until a payment of exactly the minimum is confirmed
            assert (await plans.offer(c, tenant, payable=True, country="US"))["active"] is None
            minor = to_minor_units(Decimal(biz["minimum_monthly"]), "USD")
            for amount, cur in ((minor - 1, "USD"), (minor, "EUR")):
                with pytest.raises(PartnerError) as e:
                    await plans.activate(
                        c, tenant, sid, payment_ref="pi_bad", amount_minor=amount, currency=cur
                    )
                assert e.value.code == "PAYMENT_AMOUNT_MISMATCH"
            done = await plans.activate(
                c, tenant, sid, payment_ref="pi_" + sid[:8], amount_minor=minor, currency="USD"
            )
            assert done["activated"] and done["subscription"]["status"] == "ACTIVE"
            repeat = await plans.activate(
                c, tenant, sid, payment_ref="pi_" + sid[:8], amount_minor=minor, currency="USD"
            )
            assert repeat["activated"]  # the same confirmation changes nothing
            with pytest.raises(PartnerError) as e:
                await plans.activate(
                    c, tenant, sid, payment_ref="pi_other", amount_minor=minor, currency="USD"
                )
            assert e.value.code == "PLAN_STATE_INVALID"  # one plan row is paid once

    run(rt_url, work)


def test_a_bigger_plan_replaces_the_current_one_a_smaller_or_same_one_is_not_self_serve(
    rt_url: str,
) -> None:
    tenant = uid()

    async def work(eng: Any) -> None:
        async with tenant_transaction(eng, ctx(tenant)) as c:
            offer = await plans.offer(c, tenant, payable=True, country="US")
        biz, adv, ess = (
            price_of(offer, "business"),
            price_of(offer, "advanced"),
            price_of(offer, "essentials"),
        )
        for tier, p in (("business", biz), ("advanced", adv)):
            async with tenant_transaction(eng, ctx(tenant)) as c:
                held = await start(c, tenant, tier, p)
                sid = held["subscription"]["subscription_id"]
                await plans.activate(
                    c,
                    tenant,
                    sid,
                    payment_ref=f"pi_{tier}_{sid[:6]}",
                    amount_minor=to_minor_units(Decimal(p["minimum_monthly"]), "USD"),
                    currency="USD",
                )
        async with tenant_transaction(eng, ctx(tenant)) as c:
            seen = await plans.offer(c, tenant, payable=True, country="US")
            assert (
                seen["active"]["tier"] == "advanced"
            )  # the business plan was replaced, so there is exactly one
            for tier, p, code in (
                ("advanced", adv, "ALREADY_ON_PLAN"),
                ("business", biz, "DOWNGRADE_NOT_SELF_SERVE"),
                ("essentials", ess, "DOWNGRADE_NOT_SELF_SERVE"),
            ):
                with pytest.raises(PartnerError) as e:
                    await start(c, tenant, tier, p)
                assert e.value.code == code

    run(rt_url, work)


def test_a_later_operator_change_does_not_reprice_a_company_that_has_paid_and_replaces_a_stale_wait(
    rt_url: str,
) -> None:
    paid_tenant, waiting_tenant = uid(), uid()

    async def work(eng: Any) -> None:
        async with eng.begin() as c:
            offer = await plans.offer(c, paid_tenant, payable=True, country="US") if False else None  # noqa: F841 - the offer needs a tenant context
        async with tenant_transaction(eng, ctx(paid_tenant)) as c:
            adv = price_of(
                await plans.offer(c, paid_tenant, payable=True, country="US"), "advanced"
            )
            held = await start(c, paid_tenant, "advanced", adv)
            sid = held["subscription"]["subscription_id"]
            await plans.activate(
                c,
                paid_tenant,
                sid,
                payment_ref="pi_keep_" + sid[:6],
                amount_minor=to_minor_units(Decimal(adv["minimum_monthly"]), "USD"),
                currency="USD",
            )
        async with tenant_transaction(eng, ctx(waiting_tenant)) as c:
            first = await start(c, waiting_tenant, "advanced", adv)

        new_charge, new_min = (
            str(Decimal(adv["charge"]) + Decimal("0.10")),
            str(Decimal(adv["minimum_monthly"]) + Decimal(11)),
        )
        async with eng.begin() as c, operator_scope(c):
            await tiers.set_price(
                c, OPERATOR, "advanced", {"charge": new_charge, "minimum_monthly": new_min}
            )

        async with tenant_transaction(
            eng, ctx(paid_tenant)
        ) as c:  # the company that paid keeps the price it signed
            kept = (await plans.offer(c, paid_tenant, payable=True, country="US"))["active"]
            assert (Decimal(kept["charge"]), Decimal(kept["minimum_monthly"])) == (
                Decimal(adv["charge"]),
                Decimal(adv["minimum_monthly"]),
            )
        async with tenant_transaction(
            eng, ctx(waiting_tenant)
        ) as c:  # the wait at the old price is refused, then replaced by one at the new price
            with pytest.raises(PartnerError) as e:
                await start(c, waiting_tenant, "advanced", adv)
            assert e.value.code == "PRICE_CHANGED"
            fresh = price_of(
                await plans.offer(c, waiting_tenant, payable=True, country="US"), "advanced"
            )
            second = await start(c, waiting_tenant, "advanced", fresh)
            assert (
                second["subscription"]["subscription_id"]
                != first["subscription"]["subscription_id"]
            )
            assert Decimal(second["amount"]) == Decimal(new_min)

    run(rt_url, work)


def test_a_company_sees_only_its_own_plan(rt_url: str) -> None:
    mine, other = uid(), uid()

    async def work(eng: Any) -> None:
        async with tenant_transaction(eng, ctx(mine)) as c:
            p = price_of(await plans.offer(c, mine, payable=True, country="US"), "essentials")
            held = await start(c, mine, "essentials", p)
            sid = held["subscription"]["subscription_id"]
        async with tenant_transaction(eng, ctx(other)) as c:
            seen = await plans.offer(c, other, payable=True, country="US")
            assert seen["waiting"] is None and seen["active"] is None
            assert (
                await plans.find(c, other, sid) is None
            )  # another company's plan row does not exist for this one

    run(rt_url, work)


def test_the_operators_rate_is_added_to_the_price_and_a_country_with_none_is_refused(
    rt_url: str,
) -> None:
    indian, canadian = uid(), uid()

    async def work(eng: Any) -> None:
        async with eng.begin() as c, commercial_scope(c):
            await tax_register.set_rate(c, OPERATOR, "IN", {"tax_name": "GST", "percent": "18"})
        async with tenant_transaction(eng, ctx(indian)) as c:
            p = price_of(await plans.offer(c, indian, payable=True, country="IN"), "business")
            assert (
                p["currency"],
                p["minimum_monthly"],
                p["tax_amount"],
                p["tax_label"],
                p["total"],
            ) == ("INR", "13410.00", "2413.80", "GST 18%", "15823.80")
            held = await plans.start(
                c,
                indian,
                "business",
                expected_charge=p["charge"],
                expected_minimum=p["minimum_monthly"],
                expected_currency="INR",
                principal=uid(),
                legal_name="Acme India",
                country="IN",
            )
            assert (held["amount"], held["tax_amount"]) == ("13410.00", "2413.80")
            sid = held["subscription"]["subscription_id"]
            with pytest.raises(PartnerError) as e:
                await plans.activate(
                    c, indian, sid, payment_ref="pi_net", amount_minor=1341000, currency="INR"
                )
            assert e.value.code == "PAYMENT_AMOUNT_MISMATCH"
            done = await plans.activate(
                c, indian, sid, payment_ref="pi_in_" + sid[:8], amount_minor=1582380, currency="INR"
            )
            assert done["subscription"]["tax_amount"] == "2413.80"
        async with tenant_transaction(eng, ctx(canadian)) as c:
            p = price_of(await plans.offer(c, canadian, payable=True, country="CA"), "essentials")
            assert p["total"] is None
            with pytest.raises(PartnerError) as e:
                await plans.start(
                    c,
                    canadian,
                    "essentials",
                    expected_charge=p["charge"],
                    expected_minimum=p["minimum_monthly"],
                    expected_currency="CAD",
                    principal=uid(),
                    legal_name="Acme Inc",
                    country="CA",
                )
            assert e.value.code == "TAX_NOT_CONFIGURED"

    run(rt_url, work)
