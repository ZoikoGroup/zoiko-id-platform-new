"""The operator's tax register (commercial_0052), against the real database: one rate per billing country for plan fees and invoices.

The case that matters most: a first month is paid up front with its tax, and the invoice that credits the fee gives the same tax back, so it is never charged twice.
"""

from __future__ import annotations

import asyncio
import uuid
from decimal import Decimal

import pytest
from conftest import ctx, engine
from sqlalchemy import text
from test_activation_payment_pg import D, signed_order
from test_orders_pg import setup, uid
from zid_db import tenant_transaction
from zid_platform.modules.commercial.application import activation_service as activations
from zid_platform.modules.commercial.application import invoicing_service as inv
from zid_platform.modules.commercial.application import orders_service as orders
from zid_platform.modules.commercial.domain.orders import QuoteLine
from zid_platform.modules.commercial.ports import NoTaxConfigured, operator_scope, tax_register


def test_a_rate_is_added_to_the_first_month_and_the_invoice_that_credits_it_gives_the_tax_back(
    rt_url: str, owner_url: str
) -> None:
    from test_invoicing_pg import ENTITY, LAST, rated_month

    ae, cco, cfo, founder, activator, drafter, issuer = (
        uid(),
        uid(),
        uid(),
        uid(),
        uid(),
        uid(),
        uid(),
    )
    tenant = uid()

    async def run() -> None:
        book = await setup(rt_url, owner_url, cco=cco, cfo=cfo, founder=founder)
        async with engine(rt_url) as eng, eng.begin() as c:
            order = await signed_order(
                c, book, tenant=tenant, ae=ae, lines=[QuoteLine(1, "ZID-BASE", "BUSINESS", D(1))]
            )
            await orders.activate(c, order["order_id"], actor=activator, require_payment=True)
        oid = order["order_id"]
        async with engine(owner_url) as eng, eng.begin() as c:
            await c.execute(
                text(
                    "UPDATE commercial.account a SET country = 'NL' FROM commercial.account_tenant t WHERE t.account_id = a.account_id AND t.tenant_id = :t"
                ),
                {"t": uuid.UUID(tenant)},
            )
        async with engine(rt_url) as eng:
            # no rate for the country: not payable online, and nothing is recorded
            async with eng.begin() as c:
                with pytest.raises(activations.ActivationError) as e:
                    await activations.price_tax(c, tenant, oid)
                assert e.value.code == "TAX_NOT_CONFIGURED"
            async with eng.begin() as c, operator_scope(c):
                await tax_register.set_rate(c, founder, "nl", {"tax_name": "VAT", "percent": "20"})
            async with eng.begin() as c:
                assert await activations.price_tax(c, tenant, oid) == (D("299.80"), "VAT 20%")
                with pytest.raises(
                    activations.ActivationError
                ) as e:  # the fee without its tax is not enough
                    await activations.record_payment(
                        c, tenant, oid, payment_ref="pi_net", amount_minor=1499_00, currency="USD"
                    )
                assert e.value.code == "ACTIVATION_AMOUNT_MISMATCH"
                await activations.record_payment(
                    c, tenant, oid, payment_ref="pi_tax", amount_minor=1798_80, currency="USD"
                )

        await rated_month(rt_url, tenant)
        async with engine(rt_url) as eng:
            async with tenant_transaction(eng, ctx(tenant)) as c:
                draft = await inv.create_draft(
                    c, tenant_id=tenant, month=LAST, issuing_entity=ENTITY, actor=drafter
                )
            async with tenant_transaction(eng, ctx(tenant)) as c:
                done = await inv.issue(
                    c,
                    draft["invoice_id"],
                    issuer=issuer,
                    tax=NoTaxConfigured(),
                    payment_terms_days=30,
                    allow_zero_tax=False,
                    region="global",
                )
        lines = done["lines"]
        charged = sum(Decimal(ln["net"]) for ln in lines if Decimal(ln["net"]) > 0)
        credit = next(ln for ln in lines if ln["kind"] == "CREDIT")
        assert Decimal(credit["tax"]) == D("-299.80")
        # tax on the invoice is the tax on everything charged, less what was already collected
        assert Decimal(done["tax_total"]) == charged * D("0.2") - D("299.80")
        assert done["tax_status"] == "CONFIGURED"

    asyncio.run(run())


def test_the_tax_given_back_in_parts_adds_up_to_what_was_collected() -> None:
    amount, tax = D("100.00"), D("0.10")
    parts = [D("33.33"), D("33.33"), D("33.34")]
    left = amount
    total = D("0")
    for take in parts:
        total += activations.tax_share({"amount": amount, "tax_amount": tax, "balance": left}, take)
        left -= take
    assert total == tax


def test_a_rate_is_never_edited_and_only_the_operator_writes(rt_url: str) -> None:
    async def run() -> None:
        async with engine(rt_url) as eng:
            with pytest.raises(Exception, match="row-level security"):
                async with eng.begin() as c:
                    await c.execute(
                        text(
                            "INSERT INTO commercial.tax_rate (country, tax_name, percent, set_by) VALUES ('ZZ', 'VAT', 1, :b)"
                        ),
                        {"b": uuid.uuid4()},
                    )
            async with eng.begin() as c, operator_scope(c):
                for body in (
                    {"tax_name": "VAT", "percent": "100"},
                    {"tax_name": "", "percent": "5"},
                    {"tax_name": "VAT", "percent": "x"},
                ):
                    with pytest.raises(tax_register.TaxRateError):
                        await tax_register.set_rate(c, uid(), "ZZ", body)
                await tax_register.set_rate(c, uid(), "UK", {"tax_name": "VAT", "percent": "20"})
                assert await tax_register.tax_on(c, country="gb", net=D("10")) == (
                    D("2.00"),
                    "VAT 20%",
                )
                await tax_register.set_rate(c, uid(), "GB", {"percent": ""})
                assert await tax_register.tax_on(c, country="GB", net=D("10")) is None

    asyncio.run(run())
