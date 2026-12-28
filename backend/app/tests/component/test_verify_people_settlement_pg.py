"""The monthly settlement of identity-verification checks above the minimum (verify_api_0023), against the real database.

A company pays its plan's minimum up front. When a month has ended the settlement charges what the month came to beyond that: the greater of checks x price and the minimum, less what was
already paid. The signed price is used, a month is settled once, a failed charge is tried again, and only completed production checks count.
"""

from __future__ import annotations

import asyncio
import uuid
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from typing import Any

import pytest
from conftest import ctx, engine
from sqlalchemy import text
from zid_db import tenant_transaction
from zid_platform.modules.commercial.ports import (
    PaymentResult,
    RecordingPayments,
    invoicing,
    tax_register,
    to_minor_units,
)
from zid_platform.modules.commercial.ports import operator_scope as commercial_scope
from zid_platform.modules.verify_api.application import people_plan_service as plans
from zid_platform.modules.verify_api.application import people_settlement_service as settle
from zid_platform.modules.verify_api.application import usage_service
from zid_platform.modules.verify_api.domain.model import PartnerError
from zid_platform.modules.verify_api.infrastructure.go_live_store import operator_scope

D = Decimal
OPERATOR = str(uuid.uuid4())


def uid() -> str:
    return str(uuid.uuid4())


class Payments(RecordingPayments):
    """The recording processor, with a payment reference of its own for every capture (a real processor never repeats one, and one payment may pay only one settlement)."""

    async def capture(self, **kw: Any) -> PaymentResult:
        done = await super().capture(**kw)
        return PaymentResult(
            done.status,
            provider_ref=f"pi_{uuid.uuid4().hex}" if done.status == "CAPTURED" else None,
            failure_code=done.failure_code,
        )


def previous_month(now: datetime | None = None) -> date:
    n = now or datetime.now(UTC)
    return date(n.year - (n.month == 1), (n.month - 2) % 12 + 1, 1)


def at(month: date, day: int = 10) -> datetime:
    return datetime(month.year, month.month, day, 12, tzinfo=UTC)


async def buy(
    eng: Any, oeng: Any, tenant: str, tier: str, when: datetime, *, customer: bool = True
) -> dict[str, Any]:
    """A company that chose a plan and paid, with the plan's start moved into the month asked for. Returns the plan's signed price."""
    async with tenant_transaction(eng, ctx(tenant)) as c:
        offer = await plans.offer(c, tenant, payable=True, country="US")
        p = next(x for x in offer["plans"] if x["tier"] == tier)
        held = await plans.start(
            c,
            tenant,
            tier,
            expected_charge=p["charge"],
            expected_minimum=p["minimum_monthly"],
            expected_currency="USD",
            principal=uid(),
            legal_name="Acme Ltd",
            country="US",
        )
        sid = held["subscription"]["subscription_id"]
        await plans.activate(
            c,
            tenant,
            sid,
            payment_ref="pi_" + sid[:10],
            amount_minor=to_minor_units(D(p["minimum_monthly"]), "USD"),
            currency="USD",
        )
        if customer:
            account = await invoicing.account_of_tenant(c, tenant)
            await invoicing.set_payment_customer(
                c,
                account["account_id"],
                provider="stripe",
                customer_ref="cus_" + tenant[:8],
                actor=OPERATOR,
            )
    async with oeng.begin() as owner:
        await owner.execute(
            text(
                "UPDATE verify.people_subscription SET activated_at = :a WHERE tenant_id = :t AND status = 'ACTIVE'"
            ),
            {"a": when, "t": uuid.UUID(tenant)},
        )
    return p


def run(rt_url: str, owner_url: str, work: Any) -> Any:
    async def go() -> Any:
        async with engine(rt_url) as eng, engine(owner_url) as oeng:
            return await work(eng, oeng)

    return asyncio.run(go())


async def settle_month(eng: Any, month: date, payments: Any) -> dict[str, Any]:
    async with eng.begin() as c, operator_scope(c):
        return await settle.run_month(
            c, month, payments=payments, operator=OPERATOR, now=datetime.now(UTC)
        )


def fake_counts(monkeypatch: pytest.MonkeyPatch, counts: dict[str, int]) -> None:
    async def billable(conn: Any, month: date) -> int:
        return counts.get(
            (await conn.execute(text("SELECT current_setting('app.tenant_id', true)"))).scalar(), 0
        )

    monkeypatch.setattr(usage_service, "billable_checks", billable)


@pytest.fixture(autouse=True)
def us_tax_is_zero(rt_url: str, owner_url: str) -> None:
    """These rules are about prices: the US buyer's rate is entered as zero. Tax has its own test."""

    async def work(eng: Any, _oeng: Any) -> None:
        async with eng.begin() as c, commercial_scope(c):
            await tax_register.set_rate(
                c, OPERATOR, "US", {"tax_name": "Sales tax", "percent": "0"}
            )

    run(rt_url, owner_url, work)


def test_the_arithmetic_is_the_greater_of_usage_and_the_minimum_less_what_was_prepaid() -> None:
    a = settle.amounts(charge=D("1.29"), minimum=D("149"), checks=600, bought_in_month=True)
    assert (a["usage"], a["month_charge"], a["prepaid"], a["due"]) == (
        D("774.00"),
        D("774.00"),
        D("149"),
        D("625.00"),
    )
    b = settle.amounts(charge=D("1.29"), minimum=D("149"), checks=10, bought_in_month=True)
    assert (b["month_charge"], b["due"]) == (D("149"), D("0.00"))  # the minimum was already paid
    c = settle.amounts(charge=D("1.29"), minimum=D("149"), checks=10, bought_in_month=False)
    assert c["due"] == D("149")  # a later month pays the minimum at month end
    assert settle.amounts(charge=D("0.333333"), minimum=D("0"), checks=3, bought_in_month=False)[
        "due"
    ] == D("1.00")  # rounded once to the cent


def test_a_month_that_has_not_ended_cannot_be_settled() -> None:
    now = datetime(2026, 12, 15, tzinfo=UTC)
    assert settle.check_month("2026-11", now) == date(2026, 11, 1)
    for value in ("2026-12", "2027-01"):
        with pytest.raises(PartnerError) as e:
            settle.check_month(value, now)
        assert e.value.code == "MONTH_NOT_OVER"
    with pytest.raises(PartnerError):
        settle.check_month("November", now)


def test_each_company_is_charged_what_its_month_came_to_beyond_the_minimum_and_a_month_is_settled_once(
    rt_url: str, owner_url: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    month = previous_month()
    new, old, quiet, nocard = uid(), uid(), uid(), uid()
    payments = Payments()

    async def work(eng: Any, oeng: Any) -> None:
        bought = await buy(
            eng, oeng, new, "business", at(month)
        )  # bought in the month: its minimum was paid up front
        older = await buy(
            eng,
            oeng,
            old,
            "essentials",
            at(date(month.year - (month.month <= 2), (month.month - 3) % 12 + 1, 5)),
        )  # bought earlier
        await buy(eng, oeng, quiet, "advanced", at(month, 3))
        await buy(eng, oeng, nocard, "business", at(month, 4), customer=False)
        fake_counts(monkeypatch, {new: 600, old: 10, quiet: 0, nocard: 600})

        first = await settle_month(eng, month, payments)
        by = {i["tenant_id"]: i for i in first["items"]}
        usage_new = (D(bought["charge"]) * 600).quantize(D("0.01"))
        assert by[new]["status"] == "PAID" and D(by[new]["amount_due"]) == max(
            usage_new, D(bought["minimum_monthly"])
        ) - D(bought["minimum_monthly"])
        assert (by[new]["checks"], by[new]["prepaid"]) == (
            600,
            format(D(bought["minimum_monthly"]), "f"),
        )
        assert by[old]["status"] == "PAID" and D(by[old]["amount_due"]) == D(
            older["minimum_monthly"]
        )  # a later month pays its minimum at month end
        assert by[quiet]["status"] == "NOTHING_DUE"  # its prepaid minimum covered the whole month
        assert (
            by[nocard]["status"] == "FAILED" and by[nocard]["failure_code"] == "NO_PAYMENT_CUSTOMER"
        )
        charged = {ref: amount for ref, amount, _ in payments.captured}
        assert len(charged) == 2 and sorted(charged.values()) == sorted(
            [D(by[new]["amount_due"]), D(by[old]["amount_due"])]
        )

        again = await settle_month(eng, month, payments)  # nothing is charged twice
        by2 = {i["tenant_id"]: i for i in again["items"]}
        assert by2[new]["skipped"] and by2[old]["skipped"] and by2[quiet]["skipped"]
        assert len(payments.captured) == 2

    run(rt_url, owner_url, work)


def test_a_declined_charge_is_a_failed_settlement_that_the_next_run_tries_again(
    rt_url: str, owner_url: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    month = previous_month()
    tenant = uid()
    payments = Payments(decline_next=1)

    async def work(eng: Any, oeng: Any) -> None:
        await buy(eng, oeng, tenant, "business", at(month))
        fake_counts(monkeypatch, {tenant: 5000})
        first = next(
            i
            for i in (await settle_month(eng, month, payments))["items"]
            if i["tenant_id"] == tenant
        )
        assert (
            first["status"] == "FAILED"
            and first["failure_code"] == "CARD_DECLINED"
            and first["attempts"] == 1
        )
        second = next(
            i
            for i in (await settle_month(eng, month, payments))["items"]
            if i["tenant_id"] == tenant
        )
        assert second["status"] == "PAID" and second["attempts"] == 2 and not second["skipped"]
        assert len(payments.captured) == 1
        async with tenant_transaction(eng, ctx(tenant)) as c:  # the company sees its own settlement
            mine = (await plans.offer(c, tenant, payable=True, country="US"))["settlements"]
            assert [(s["month"], s["status"]) for s in mine] == [(month.isoformat()[:7], "PAID")]

    run(rt_url, owner_url, work)


async def scheduled(
    eng: Any, month: date, payments: Any, now: datetime, max_attempts: int = 3
) -> dict[str, Any]:
    """The worker's run: the system principal, and a failed charge that waits a day and is tried a limited number of times."""
    async with eng.begin() as c, operator_scope(c):
        return await settle.run_month(
            c,
            month,
            payments=payments,
            operator=settle.SCHEDULER,
            now=now,
            auto=settle.AutoPolicy(retry_after=timedelta(hours=24), max_attempts=max_attempts),
        )


def mine(done: dict[str, Any], tenant: str) -> dict[str, Any]:
    return next(i for i in done["items"] if i["tenant_id"] == tenant)


def test_the_month_a_scheduled_run_settles_is_the_one_before_this_one() -> None:
    assert settle.previous_month(datetime(2026, 12, 15, tzinfo=UTC)) == date(2026, 11, 1)
    assert settle.previous_month(datetime(2027, 1, 2, tzinfo=UTC)) == date(2026, 12, 1)


def test_a_scheduled_run_waits_before_trying_a_declined_charge_again_and_then_gives_up(
    rt_url: str, owner_url: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    month = previous_month()
    tenant = uid()
    payments = Payments(decline_next=5)
    start = datetime.now(UTC)

    async def work(eng: Any, oeng: Any) -> None:
        await buy(eng, oeng, tenant, "business", at(month))
        fake_counts(monkeypatch, {tenant: 5000})
        first = await scheduled(eng, month, payments, start, max_attempts=2)
        assert mine(first, tenant)["status"] == "FAILED" and mine(first, tenant)["attempts"] == 1
        # ten seconds later (the worker's next pass): not charged again
        again = await scheduled(eng, month, payments, start + timedelta(seconds=10), max_attempts=2)
        assert mine(again, tenant)["attempts"] == 1 and again["waiting_to_retry"] >= 1
        # a day later: the second and last try, which is declined too
        second = await scheduled(eng, month, payments, start + timedelta(hours=25), max_attempts=2)
        assert mine(second, tenant)["attempts"] == 2 and mine(second, tenant)["status"] == "FAILED"
        # a day after that: it has used its tries and waits for an operator
        third = await scheduled(eng, month, payments, start + timedelta(hours=60), max_attempts=2)
        assert mine(third, tenant)["attempts"] == 2 and third["waiting_to_retry"] >= 1
        assert len(payments.captured) == 0
        # an operator can still run it by hand, which has no such limit, and it is paid
        payments.decline_next = 0
        manual = await settle_month(eng, month, payments)
        assert mine(manual, tenant)["status"] == "PAID" and mine(manual, tenant)["attempts"] == 3

    run(rt_url, owner_url, work)


def test_a_scheduled_run_charges_once_and_is_recorded_under_the_system_principal(
    rt_url: str, owner_url: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    month = previous_month()
    tenant = uid()
    payments = Payments()
    now = datetime.now(UTC)

    async def work(eng: Any, oeng: Any) -> None:
        await buy(eng, oeng, tenant, "essentials", at(month))
        fake_counts(monkeypatch, {tenant: 3000})
        first = await scheduled(eng, month, payments, now)
        assert mine(first, tenant)["status"] == "PAID" and len(payments.captured) == 1
        second = await scheduled(eng, month, payments, now + timedelta(minutes=5))
        assert mine(second, tenant)["skipped"] is True and len(payments.captured) == 1
        async with oeng.begin() as owner:
            by = (
                await owner.execute(
                    text("SELECT created_by FROM verify.people_settlement WHERE tenant_id = :t"),
                    {"t": uuid.UUID(tenant)},
                )
            ).scalar()
        assert str(by) == settle.SCHEDULER

    run(rt_url, owner_url, work)


def test_only_completed_production_checks_with_a_final_result_are_counted(
    rt_url: str, owner_url: str
) -> None:
    month = previous_month()
    tenant, other = uid(), uid()

    async def plant(oeng: Any, tenant_id: str, rows: list[tuple[str, str | None]]) -> None:
        app = uuid.uuid4()
        async with oeng.begin() as owner:
            await _plant_rows(owner, tenant_id, app, rows)

    async def _plant_rows(
        owner: Any, tenant_id: str, app: uuid.UUID, rows: list[tuple[str, str | None]]
    ) -> None:
        await owner.execute(
            text(
                "INSERT INTO verify.api_application (application_id, tenant_id, name, environment, status, scopes, redirect_origins, created_by) "
                "VALUES (:a, :t, 'settlement test', 'PRODUCTION', 'ACTIVE', '{sessions.write}', '{}', :by)"
            ),
            {"a": app, "t": uuid.UUID(tenant_id), "by": uuid.UUID(OPERATOR)},
        )
        for env, outcome in rows:
            sid = "vfs_" + uuid.uuid4().hex
            await owner.execute(
                text(
                    "INSERT INTO verify.api_session (session_id, tenant_id, application_id, environment, customer_reference, workflow_id, workflow_version, country, region, purpose_code, locale, status, created_at, expires_at) "
                    "VALUES (:s, :t, :a, :e, 'ref', 'default', '2026-11', 'GB', 'uk', 'customer_onboarding', 'en', 'completed', :c, :x)"
                ),
                {
                    "s": sid,
                    "t": uuid.UUID(tenant_id),
                    "a": app,
                    "e": env,
                    "c": at(month),
                    "x": at(month, 20),
                },
            )
            if outcome:
                await owner.execute(
                    text(
                        "INSERT INTO verify.api_decision (decision_id, session_id, tenant_id, decision_version, outcome, checks, reason_codes, sandbox, policy_version, region, completed_at) "
                        "VALUES (:d, :s, :t, 1, :o, '{}'::jsonb, '{}', :sb, 'p1', 'uk', :c)"
                    ),
                    {
                        "d": "dec_" + uuid.uuid4().hex,
                        "s": sid,
                        "t": uuid.UUID(tenant_id),
                        "o": outcome,
                        "sb": env == "SANDBOX",
                        "c": at(month),
                    },
                )

    async def work(eng: Any, oeng: Any) -> None:
        await plant(
            oeng,
            tenant,
            [
                ("PRODUCTION", "verified"),
                ("PRODUCTION", "not_verified"),
                ("PRODUCTION", "inconclusive"),
                ("PRODUCTION", "review_required"),
                ("PRODUCTION", None),
                ("SANDBOX", "verified"),
            ],
        )
        await plant(oeng, other, [("PRODUCTION", "verified")] * 3)
        async with tenant_transaction(eng, ctx(tenant)) as c:
            assert (
                await usage_service.billable_checks(c, month) == 2
            )  # not the open, undecided, inconclusive, review or sandbox ones, and not another company's
            assert (
                await usage_service.billable_checks(
                    c, date(month.year - (month.month == 1), (month.month - 2) % 12 + 1, 1)
                )
                == 0
            )

    run(rt_url, owner_url, work)


def test_tax_is_added_to_the_settlement_and_a_country_with_no_rate_is_not_charged(
    rt_url: str, owner_url: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    month = previous_month()
    tenant = uid()
    payments = Payments()

    async def rate(eng: Any, percent: str) -> None:
        async with eng.begin() as c, commercial_scope(c):
            await tax_register.set_rate(
                c, OPERATOR, "US", {"tax_name": "Sales tax", "percent": percent}
            )

    async def work(eng: Any, oeng: Any) -> None:
        await buy(eng, oeng, tenant, "business", at(month))
        async with oeng.begin() as owner:  # a plan bought before the country was kept
            await owner.execute(
                text("UPDATE verify.people_subscription SET country = NULL WHERE tenant_id = :t"),
                {"t": uuid.UUID(tenant)},
            )
        fake_counts(monkeypatch, {tenant: 5000})
        await rate(eng, "")
        refused = mine(await settle_month(eng, month, payments), tenant)
        assert (refused["status"], refused["failure_code"], refused["attempts"]) == (
            "FAILED",
            "TAX_NOT_CONFIGURED",
            0,
        )
        assert len(payments.captured) == 0
        await rate(eng, "10")
        done = await settle_month(eng, month, payments)
        paid = mine(done, tenant)
        tax = (D(paid["amount_due"]) / 10).quantize(D("0.01"))
        assert (paid["status"], D(paid["tax_amount"])) == ("PAID", tax), paid
        assert D(paid["amount_due"]) + tax in [amount for _, amount, _ in payments.captured]
        charged = [i for i in done["items"] if i["status"] == "PAID" and not i["skipped"]]
        assert D(done["total_charged"]) == sum(
            D(i["amount_due"]) + D(i["tax_amount"]) for i in charged
        )

    run(rt_url, owner_url, work)
