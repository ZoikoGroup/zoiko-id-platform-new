"""The agent-only plan switch (ZID_AGENT_PLAN_ENFORCEMENT) and the plan check on bills and agent runs, against PostgreSQL.

What these hold: with the agent switch on `enforce`, an agent feature is refused on a plan that lacks it even while the platform-wide switch stays on `shadow`; with the switch left on `inherit`
the agent features follow the platform-wide mode (so nothing changes until someone sets it); adding a bill and starting an agent need the agent identities feature (Business and above), reading never does.
"""

from __future__ import annotations

import asyncio
import uuid
from datetime import UTC, datetime
from types import SimpleNamespace
from typing import Any

from conftest import ctx, engine
from zid_db import tenant_transaction
from zid_errors import ZidError
from zid_platform.modules.commercial.infrastructure import catalogue_store as store
from zid_platform.modules.machine.api import agents as agents_api
from zid_platform.modules.machine.api import registers as registers_api
from zid_platform.settings import Settings


def request(*, agent: str | None, platform: str = "shadow") -> Any:
    state = SimpleNamespace(commercial_enforcement=platform)
    if agent is not None:
        state.agent_plan_enforcement = agent
    return SimpleNamespace(app=SimpleNamespace(state=state))


def code_for(rt_url: str, plan: str, gate: Any, req: Any) -> str | None:
    """The refusal code the gate gives a company on `plan`, or None when it lets the company through."""
    tenant = str(uuid.uuid4())

    async def go() -> str | None:
        async with engine(rt_url) as eng:
            async with tenant_transaction(eng, ctx(tenant)) as c:
                await store.set_entitlement(
                    c,
                    tenant_id=tenant,
                    plan_code=plan,
                    price_book_id=None,
                    actor=str(uuid.uuid4()),
                    now=datetime.now(UTC),
                )
            async with tenant_transaction(eng, ctx(tenant)) as c:
                try:
                    await gate(c, req)
                except ZidError as e:
                    return e.code
                return None

    return asyncio.run(go())


def test_the_agent_switch_refuses_a_plan_without_agents_while_the_platform_switch_stays_shadow(
    rt_url: str,
) -> None:
    on = request(agent="enforce", platform="shadow")
    assert code_for(rt_url, "LAUNCH", registers_api._plan, on) == "ENTITLEMENT_REQUIRED"
    assert code_for(rt_url, "BUSINESS", registers_api._plan, on) is None
    assert code_for(rt_url, "SCALE", registers_api._plan, on) is None


def test_left_on_inherit_nothing_changes_until_someone_sets_it(rt_url: str) -> None:
    # the app resolves inherit to the platform mode; shadow reports and lets everything through
    assert (
        code_for(rt_url, "LAUNCH", registers_api._plan, request(agent="shadow", platform="shadow"))
        is None
    )
    assert (
        code_for(rt_url, "LAUNCH", registers_api._plan, request(agent=None, platform="shadow"))
        is None
    )
    assert (
        code_for(rt_url, "LAUNCH", registers_api._plan, request(agent=None, platform="enforce"))
        == "ENTITLEMENT_REQUIRED"
    )


def test_the_setting_resolves_inherit_to_the_platform_mode() -> None:
    base = {
        "database_url": "postgresql+asyncpg://x:y@localhost:1/z",
        "token_issuer": "http://i",
        "token_audience": "http://a",
        "public_base_url": "http://a",
    }
    assert Settings(**base, commercial_enforcement="shadow").agent_plan_mode == "shadow"  # type: ignore[arg-type]
    assert Settings(**base, commercial_enforcement="enforce").agent_plan_mode == "enforce"  # type: ignore[arg-type]
    assert (
        Settings(
            **base, commercial_enforcement="shadow", agent_plan_enforcement="enforce"
        ).agent_plan_mode
        == "enforce"
    )  # type: ignore[arg-type]
    assert (
        Settings(
            **base, commercial_enforcement="enforce", agent_plan_enforcement="off"
        ).agent_plan_mode
        == "off"
    )  # type: ignore[arg-type]


def test_registering_an_agent_follows_the_same_switch(rt_url: str) -> None:
    async def identity(c: Any, req: Any) -> Any:
        return await agents_api._identity_plan(c, req, new_identity=False)

    on = request(agent="enforce", platform="shadow")
    assert code_for(rt_url, "LAUNCH", identity, on) == "ENTITLEMENT_REQUIRED"
    assert code_for(rt_url, "BUSINESS", identity, on) is None
