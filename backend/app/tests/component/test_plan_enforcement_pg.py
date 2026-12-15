"""Turning plan limits on in production (docs/specs/plan-enforcement-design.md): shadow refusals are kept and only their own company or the operator sees them,
and a deployment can start every new company with its limits applied."""

from __future__ import annotations

import asyncio
from typing import Any

from conftest import ctx, engine
from onboarding_fixture import onboard
from sqlalchemy import text
from zid_db import tenant_transaction
from zid_platform.modules.commercial.ports import (
    configure_new_company_enforcement,
    enforce_new_company,
    enforcement_store,
    operator_scope,
    refusal_store,
    require_feature,
)

SCIM = "advanced.scim-automated-provisioning"


def run(rt_url: str, tenant: str, fn: Any) -> Any:
    async def go() -> Any:
        async with engine(rt_url) as eng, tenant_transaction(eng, ctx(tenant)) as c:
            return await fn(c)

    return asyncio.run(go())


def rows(rt_url: str, tenant: str) -> list[tuple[str, str, str, int]]:
    async def read(c: Any) -> Any:
        r = await c.execute(
            text("SELECT kind, item, plan_code, times FROM commercial.shadow_refusal ORDER BY item")
        )
        return [tuple(x) for x in r]

    return run(rt_url, tenant, read)  # type: ignore[no-any-return]


def test_a_shadow_refusal_is_kept_once_a_minute_and_only_its_company_and_the_operator_see_it(
    rt_url: str,
) -> None:
    a, b = (
        onboard(rt_url),
        onboard(rt_url),
    )  # no entitlement row: the Developer plan, which has no SCIM

    async def use(c: Any) -> None:
        assert (await require_feature(c, SCIM, enforcement="shadow")).allowed

    for tenant in (a.tenant, a.tenant, b.tenant):
        run(rt_url, tenant, use)
    assert rows(rt_url, a.tenant) == [
        ("FEATURE", SCIM, "DEVELOPER", 1)
    ]  # the second use within a minute adds nothing

    async def everyone(c: Any) -> Any:
        async with operator_scope(c):
            return await refusal_store.every_company(c)

    assert {r["tenant_id"] for r in run(rt_url, a.tenant, everyone)} >= {a.tenant, b.tenant}


def test_nothing_is_recorded_when_checks_are_off(rt_url: str) -> None:
    o = onboard(rt_url)

    async def use(c: Any) -> None:
        await require_feature(c, SCIM, enforcement="off")

    run(rt_url, o.tenant, use)
    assert rows(rt_url, o.tenant) == []


def test_a_new_company_starts_enforced_only_where_the_deployment_asks(rt_url: str) -> None:
    quiet, strict = onboard(rt_url), onboard(rt_url)

    async def start(tenant: str, actor: str) -> str:
        async def go(c: Any) -> str:
            await enforce_new_company(c, tenant, actor=actor)
            return str((await enforcement_store.read(c, tenant, "shadow"))["effective_mode"])

        async with engine(rt_url) as eng, tenant_transaction(eng, ctx(tenant)) as c:
            return await go(c)

    try:
        assert asyncio.run(start(quiet.tenant, quiet.owner)) == "shadow"
        configure_new_company_enforcement(True)
        assert asyncio.run(start(strict.tenant, strict.owner)) == "enforce"
    finally:
        configure_new_company_enforcement(False)
