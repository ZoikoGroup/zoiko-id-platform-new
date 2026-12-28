"""Unlimited identity verification for a company an operator chooses (CR-210), against the real database.

Only companies whose company check is complete are offered to the operator; access changes payment only, for that one company only, and is kept on the record when it ends.
"""

from __future__ import annotations

import asyncio
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from conftest import ctx, engine
from sqlalchemy import text
from test_verify_people_settlement_pg import Payments, at, buy, previous_month, run, settle_month
from zid_db import tenant_transaction
from zid_platform.modules.commercial.ports import operator_scope as commercial_scope
from zid_platform.modules.commercial.ports import tax_register
from zid_platform.modules.tenant.ports import company_directory
from zid_platform.modules.verify_api.application import go_live_service, usage_service
from zid_platform.modules.verify_api.application import people_plan_service as plans
from zid_platform.modules.verify_api.application import unlimited_service as unlimited
from zid_platform.modules.verify_api.domain.model import PartnerError
from zid_platform.modules.verify_api.infrastructure.go_live_store import operator_scope

OPERATOR = str(uuid.uuid4())
REASON = "Zoiko internal project, approved by the owner"


def uid() -> str:
    return str(uuid.uuid4())


@pytest.fixture
def companies(monkeypatch: pytest.MonkeyPatch, owner_url: str) -> dict[str, str]:
    """Two companies with a completed company check and one without."""
    made = {"verified": uid(), "other": uid(), "unverified": uid()}

    async def company(_c: Any, tenant_id: str) -> tuple[str, datetime] | None:
        if tenant_id in (made["verified"], made["other"]):
            return "COMPANY_REGISTRY_MATCHED", datetime.now(UTC)
        return None

    async def checks(_c: Any, _month: Any) -> int:
        return 500

    async def seed() -> None:
        async with engine(owner_url) as eng, eng.begin() as c:
            for name, tenant in made.items():
                await c.execute(
                    text(
                        "INSERT INTO platform.tenant (tenant_id, display_name, tenant_slug, status, deployment_mode, home_cell_id, creator_tenant_id, creator_principal_id) "
                        "VALUES (:t, :n, :s, 'ACTIVE', 'O0', :cell, :t, :t)"
                    ),
                    {
                        "t": uuid.UUID(tenant),
                        "n": f"{name} {tenant[:8]}",
                        "s": f"c-{tenant}",
                        "cell": "uk-1",
                    },
                )

    monkeypatch.setattr(go_live_service, "_company_source", company)
    monkeypatch.setattr(usage_service, "billable_checks", checks)
    monkeypatch.setattr(unlimited, "_directory", company_directory)
    asyncio.run(seed())
    return made


async def operator(eng: Any, work: Any) -> Any:
    async with tenant_transaction(eng, ctx(uid())) as c, operator_scope(c):
        return await work(c)


def test_only_verified_companies_are_offered_and_a_grant_changes_that_one_only(
    rt_url: str, owner_url: str, companies: dict[str, str]
) -> None:
    mine, other, unverified = companies["verified"], companies["other"], companies["unverified"]

    async def work() -> None:
        async with engine(rt_url) as eng:
            listed = {r["tenant_id"]: r for r in await operator(eng, unlimited.operator_list)}
            assert mine in listed and other in listed and unverified not in listed
            assert listed[mine]["unlimited"] is False and listed[mine]["checks_this_month"] == 500

            with pytest.raises(PartnerError) as e:
                await operator(
                    eng,
                    lambda c: unlimited.grant(c, unverified, OPERATOR, reason=REASON),
                )
            assert e.value.code == "GO_LIVE_COMPANY_NOT_VERIFIED"

            await operator(
                eng,
                lambda c: unlimited.grant(c, mine, OPERATOR, reason=REASON),
            )
            listed = {r["tenant_id"]: r for r in await operator(eng, unlimited.operator_list)}
            assert listed[mine]["unlimited"] and not listed[other]["unlimited"]
            with pytest.raises(PartnerError) as e:
                await operator(
                    eng,
                    lambda c: unlimited.grant(c, mine, OPERATOR, reason=REASON),
                )
            assert e.value.code == "UNLIMITED_ALREADY_GRANTED"

            # the company sees that it has it, not who gave it or why; production needs no paid plan; there is no plan to buy
            async with tenant_transaction(eng, ctx(mine)) as c:
                seen = (await plans.standing(c, mine))["unlimited"]
                assert set(seen) == {"granted_at"}
                assert (await go_live_service.self_serve_status(c, mine, None))["paid_plan"] is True
                with pytest.raises(PartnerError) as e:
                    await plans.start(
                        c,
                        mine,
                        "business",
                        expected_charge="1",
                        expected_minimum="1",
                        expected_currency="USD",
                        principal=uid(),
                        legal_name="A",
                        country="US",
                    )
                assert e.value.code == "UNLIMITED_ALREADY_GRANTED"
            async with tenant_transaction(eng, ctx(other)) as c:
                assert (await plans.standing(c, other))["unlimited"] is None
                assert (await go_live_service.self_serve_status(c, other, None))[
                    "paid_plan"
                ] is False

            used = await operator(eng, lambda c: unlimited.usage(c, mine))
            assert (
                used["months"][0]["unlimited"] is True
                and used["months"][0]["live"]["sessions_started"] == 0
            )
            with pytest.raises(PartnerError) as e:
                await operator(eng, lambda c: unlimited.usage(c, other))
            assert e.value.code == "NOT_FOUND"

            await operator(
                eng, lambda c: unlimited.revoke(c, mine, OPERATOR, "The project has ended")
            )
            async with tenant_transaction(eng, ctx(mine)) as c:
                assert (await plans.standing(c, mine))["unlimited"] is None
                kept = (
                    await c.execute(
                        text("SELECT revoke_reason, reason FROM verify.unlimited_access")
                    )
                ).all()
            assert [tuple(r) for r in kept] == [("The project has ended", REASON)]

    asyncio.run(work())


def test_the_monthly_settlement_charges_nothing_for_a_month_with_unlimited_access(
    rt_url: str, owner_url: str, companies: dict[str, str]
) -> None:
    mine, other = companies["verified"], companies["other"]
    month = previous_month()

    async def work(eng: Any, oeng: Any) -> None:
        async with eng.begin() as c, commercial_scope(c):
            await tax_register.set_rate(
                c, OPERATOR, "US", {"tax_name": "Sales tax", "percent": "0"}
            )
        await buy(eng, oeng, mine, "essentials", at(month))
        await buy(eng, oeng, other, "essentials", at(month))
        async with eng.begin() as c, operator_scope(c):
            await unlimited.grant(c, mine, OPERATOR, reason=REASON, now=at(month, 20))
        payments = Payments()
        out = await settle_month(eng, month, payments)
        charged = {i["tenant_id"] for i in out["items"]}
        assert out["unlimited"] >= 1 and mine not in charged
        async with tenant_transaction(eng, ctx(mine)) as c:
            assert (
                await c.execute(text("SELECT count(*) FROM verify.people_settlement"))
            ).scalar() == 0
        async with tenant_transaction(eng, ctx(other)) as c:
            assert (
                await c.execute(text("SELECT count(*) FROM verify.people_settlement"))
            ).scalar() == 1

    run(rt_url, owner_url, work)


def test_it_has_no_end_and_no_limit_until_it_is_taken_away(
    rt_url: str, owner_url: str, companies: dict[str, str], monkeypatch: pytest.MonkeyPatch
) -> None:
    mine, other = companies["verified"], companies["other"]
    paid = {"value": False}

    async def plan(_c: Any) -> bool:
        return paid["value"]

    monkeypatch.setattr(go_live_service, "_plan_source", plan)

    async def work() -> None:
        async with engine(rt_url) as eng:

            async def gate(tenant: str) -> None:
                async with tenant_transaction(eng, ctx(tenant)) as c:
                    await unlimited.require_live_allowed(c, tenant)

            await gate(other)  # never given unlimited access: not touched
            long_ago = datetime.now(UTC) - timedelta(days=3650)
            await operator(
                eng, lambda c: unlimited.grant(c, mine, OPERATOR, reason=REASON, now=long_ago)
            )
            await gate(mine)
            async with tenant_transaction(eng, ctx(mine)) as c:
                assert await unlimited.current(c, mine) is not None
                # a company sees only itself: the directory policy is not open to it
                assert (await c.execute(text("SELECT count(*) FROM platform.tenant"))).scalar() == 1

            await operator(
                eng, lambda c: unlimited.revoke(c, mine, OPERATOR, "The project has ended")
            )
            with pytest.raises(PartnerError) as e:
                await gate(mine)
            assert e.value.code == "PRODUCT_NOT_ENTITLED"
            paid["value"] = True
            await gate(mine)  # a paid plan carries on after the access ends
            paid["value"] = False
            await operator(eng, lambda c: unlimited.grant(c, mine, OPERATOR, reason=REASON))
            await gate(mine)

    asyncio.run(work())


def test_the_operator_routes_refuse_anyone_who_is_not_an_operator(
    rt_url: str, owner_url: str
) -> None:
    from test_verify_api_go_live_pg import Company

    co = Company(rt_url)
    try:
        for method, path in (
            ("get", "/operator/verify-api/companies"),
            ("post", f"/operator/verify-api/unlimited/{uid()}:grant"),
            ("post", f"/operator/verify-api/unlimited/{uid()}:revoke"),
            ("get", f"/operator/verify-api/unlimited/{uid()}/usage"),
        ):
            for headers in ({}, co.h):  # anonymous, and a company owner who is not an operator
                got = getattr(co.http, method)(path, headers=headers)
                assert got.status_code in (401, 403), (path, got.status_code)
    finally:
        co.close()
