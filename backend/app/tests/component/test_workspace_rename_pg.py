"""A workspace made at sign-up has a random name; once the company is known it is named after it, in lower case, in both places that hold it.

A taken name gets four more characters; a name a person chose is never replaced.
"""

from __future__ import annotations

import asyncio
import uuid

from conftest import ctx, engine
from onboarding_fixture import onboard
from sqlalchemy import text
from zid_db import tenant_transaction
from zid_platform.modules.tenant.infrastructure.tenant_store import insert_workspace
from zid_platform.modules.tenant.ports import (
    company_held_elsewhere,
    hold_company,
    name_workspace_after_company,
)


def uid() -> str:
    return str(uuid.uuid4())


async def _names(c, tenant: str) -> tuple[str, str]:  # type: ignore[no-untyped-def]
    t = uuid.UUID(tenant)
    slug = (
        await c.execute(
            text("SELECT tenant_slug FROM platform.tenant WHERE tenant_id = :t"), {"t": t}
        )
    ).scalar_one()
    ws = (
        await c.execute(
            text("SELECT workspace FROM platform.workspace_directory WHERE tenant_id = :t"),
            {"t": t},
        )
    ).scalar_one()
    return slug, ws


def test_the_random_name_is_replaced_by_the_company_name_and_a_chosen_one_is_not(
    rt_url: str, owner_url: str
) -> None:
    o = onboard(rt_url)
    tenant = o.tenant
    random_name = f"u-{uuid.uuid4().hex[:20]}"
    company = f"Rename Test {uid()[:6]} Limited"
    wanted = company.lower().replace(" ", "-")

    async def run() -> None:
        async with (
            engine(owner_url) as eng,
            eng.begin() as c,
        ):  # put the tenant back to a name sign-up would have made
            await c.execute(
                text("UPDATE platform.tenant SET tenant_slug = :s WHERE tenant_id = :t"),
                {"s": random_name, "t": uuid.UUID(tenant)},
            )
        async with engine(rt_url) as eng, tenant_transaction(eng, ctx(tenant)) as c:
            await insert_workspace(
                c,
                workspace=random_name,
                tenant_id=tenant,
                client_id=f"console-{uid()[:8]}",
                name="Personal workspace",
            )
            assert await name_workspace_after_company(c, tenant, company) == wanted
            assert await _names(c, tenant) == (wanted, wanted)
            assert (
                await name_workspace_after_company(c, tenant, "Another Company") is None
            )  # a chosen name stays
            assert await _names(c, tenant) == (wanted, wanted)

    asyncio.run(run())


def test_a_taken_name_gets_four_more_characters(rt_url: str, owner_url: str) -> None:
    first, second = onboard(rt_url), onboard(rt_url)
    company = f"Clash {uid()[:6]}"
    base = company.lower().replace(" ", "-")

    async def run() -> None:
        async with engine(owner_url) as eng, eng.begin() as c:
            for o in (first, second):
                await c.execute(
                    text("UPDATE platform.tenant SET tenant_slug = :s WHERE tenant_id = :t"),
                    {"s": f"u-{uuid.uuid4().hex[:20]}", "t": uuid.UUID(o.tenant)},
                )
        async with engine(rt_url) as eng:
            for o in (first, second):
                async with tenant_transaction(eng, ctx(o.tenant)) as c:
                    await insert_workspace(
                        c,
                        workspace=f"u-{uuid.uuid4().hex[:20]}",
                        tenant_id=o.tenant,
                        client_id=f"console-{uid()[:8]}",
                        name="Personal workspace",
                    )
            async with tenant_transaction(eng, ctx(first.tenant)) as c:
                assert await name_workspace_after_company(c, first.tenant, company) == base
            async with tenant_transaction(eng, ctx(second.tenant)) as c:
                got = await name_workspace_after_company(c, second.tenant, company)
                assert got is not None and got.startswith(base + "-") and len(got) == len(base) + 5
                assert await _names(c, second.tenant) == (got, got)

    asyncio.run(run())


def test_a_company_belongs_to_the_first_workspace_that_establishes_it(rt_url: str) -> None:
    first, second = onboard(rt_url), onboard(rt_url)
    number = f"{uuid.uuid4().int % 10**8:08d}"

    async def run() -> None:
        async with engine(rt_url) as eng:
            async with tenant_transaction(eng, ctx(first.tenant)) as c:
                assert not await company_held_elsewhere(c, first.tenant, "GB", number)
                assert await hold_company(c, first.tenant, "GB", number)
                assert await hold_company(
                    c, first.tenant, "gb", f" {number[:4]} {number[4:]} "
                )  # the same company, written differently, is still theirs
            async with tenant_transaction(eng, ctx(second.tenant)) as c:
                assert await company_held_elsewhere(c, second.tenant, "GB", number)
                assert await company_held_elsewhere(c, second.tenant, "gb", f" {number} ")
                assert not await hold_company(
                    c, second.tenant, "GB", number
                )  # the second one is refused
                assert not await company_held_elsewhere(
                    c, second.tenant, "DE", number
                )  # another country's register is another company
                assert await hold_company(c, second.tenant, "DE", number)

    asyncio.run(run())
