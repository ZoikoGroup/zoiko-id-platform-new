"""An unpaid account: the worker moves it along the ladder one company at a time, and a suspended or held one cannot start anything new (CR-027)."""

from __future__ import annotations

import asyncio
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from conftest import ctx, engine
from sqlalchemy import text
from test_invoicing_pg import ENTITY, LAST, rated_month, uid
from zid_db import tenant_transaction
from zid_errors import ZidError
from zid_platform.modules.commercial.application import invoicing_service as inv
from zid_platform.modules.commercial.application.adapters import NoTaxConfigured
from zid_platform.modules.commercial.ports import (
    METERED_EXTRAS,
    NEW_ENTITIES,
    require_not_restricted,
)
from zid_platform.settings import Settings

POLICY = Settings(environment="test").dunning_default_policy


async def state_of(rt_url: str, tenant: str) -> str:
    async with engine(rt_url) as eng, tenant_transaction(eng, ctx(tenant)) as c:
        return str((await inv.billing_state(c))["state"])


def test_the_worker_sweep_moves_only_the_company_that_owes(rt_url: str, owner_url: str) -> None:
    """The worker's role ignores row security, so the statements themselves must name the company: without that, one company's overdue invoice restricts everyone."""
    owing, bystander, drafter, issuer = uid(), uid(), uid(), uid()

    async def go() -> None:
        await rated_month(rt_url, owing)
        async with engine(rt_url) as eng:
            async with tenant_transaction(eng, ctx(owing)) as c:
                d = await inv.create_draft(
                    c, tenant_id=owing, month=LAST, issuing_entity=ENTITY, actor=drafter
                )
                await inv.issue(
                    c,
                    d["invoice_id"],
                    issuer=issuer,
                    tax=NoTaxConfigured(),
                    payment_terms_days=0,
                    allow_zero_tax=True,
                    region="uk-1",
                )
            async with tenant_transaction(
                eng, ctx(bystander)
            ) as c:  # a company with a billing row of its own and nothing owed
                await inv.set_safety_hold(c, bystander, on=False, reason=None)
        later = datetime.now(UTC) + timedelta(days=20)
        async with (
            engine(owner_url) as eng,
            eng.begin() as c,
        ):  # bypasses row security, as the worker's role does
            await c.execute(text("DELETE FROM commercial.dunning_policy"))
            out = await inv.sweep_overdue(c, later, default_policy=POLICY)
            assert out["moved"][owing] == ["PAST_DUE", "RESTRICTED"] and owing not in out["failed"]
            assert bystander not in out["moved"]
            assert owing not in (await inv.sweep_overdue(c, later, default_policy=POLICY))["moved"]
        assert await state_of(rt_url, owing) == "RESTRICTED"
        assert await state_of(rt_url, bystander) == "ACTIVE"

    asyncio.run(go())


def test_nothing_new_starts_when_suspended_or_held_and_only_then(rt_url: str) -> None:
    tenant, other = uid(), uid()

    async def check(who: str, category: str) -> None:
        async with engine(rt_url) as eng, tenant_transaction(eng, ctx(who)) as c:
            await require_not_restricted(c, category)

    async def move(to: str, reason: str) -> None:
        async with engine(rt_url) as eng, tenant_transaction(eng, ctx(tenant)) as c:
            await inv.transition(c, tenant, to, reason, actor=None)

    async def refused(category: str) -> Any:
        with pytest.raises(ZidError) as e:
            await check(tenant, category)
        return e.value

    async def go() -> None:
        await check(tenant, NEW_ENTITIES)  # no billing row at all
        await move("PAST_DUE", "PAYMENT_OVERDUE")
        await move("RESTRICTED", "DUNNING")
        await check(tenant, NEW_ENTITIES)  # restricted loses paid extras only
        await check(tenant, METERED_EXTRAS)
        await move("SUSPENDED", "DUNNING")
        for category in (NEW_ENTITIES, METERED_EXTRAS):
            e = await refused(category)
            assert (e.code, e.http_status) == ("ACCOUNT_RESTRICTED", 402)
        await check(other, NEW_ENTITIES)  # another company is untouched
        await move("ACTIVE", "PAID")
        await check(tenant, NEW_ENTITIES)
        async with engine(rt_url) as eng, tenant_transaction(eng, ctx(tenant)) as c:
            await inv.set_safety_hold(c, tenant, on=True, reason="acceptable-use review")
        assert (await refused(NEW_ENTITIES)).http_status == 403

    asyncio.run(go())
