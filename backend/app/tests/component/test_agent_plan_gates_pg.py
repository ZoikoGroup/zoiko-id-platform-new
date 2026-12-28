"""Agent features by plan category (30 Nov 2026), against the real database.

What decides a plan feature is the CATALOGUE (the Commercial Estate), with the founder's BAND MATRIX reported against it until the owners switch the matrix to ENFORCE. Migration commercial_0047
settled the agent rows of the Estate against the record by giving each thing its own capability:
  agent_principal   service identities (M2M): Launch and above, unchanged
  agent_identity    agent identities, mandates, switching an agent on and the readiness agent: Developer no (CR-201), Launch no, Business 5, Scale 25, Enterprise by contract
  agent_governance  the governance screens (policy, approvals, delegates, budgets): Business and above (CR-203)

The gates are the functions the routes call. They refuse only in `enforce` mode (in `shadow` they report), and the safety routes (pause, freeze, restore, suspend, revoke) are never behind a plan.
"""

from __future__ import annotations

import ast
import asyncio
import uuid
from dataclasses import replace
from datetime import UTC, datetime
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest
from access_readiness_fixture import World
from conftest import ctx, engine
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError
from zid_db import tenant_transaction
from zid_errors import ZidError
from zid_platform.modules.access_readiness.api import readiness as readiness_api
from zid_platform.modules.commercial.application import entitlement_resolver as resolver
from zid_platform.modules.commercial.infrastructure import catalogue_store as store
from zid_platform.modules.machine.api import agents as agents_api
from zid_platform.modules.machine.api import governance as governance_api
from zid_platform.modules.machine.infrastructure import agent_store


def uid() -> str:
    return str(uuid.uuid4())


def request(mode: str = "enforce") -> Any:
    return SimpleNamespace(app=SimpleNamespace(state=SimpleNamespace(commercial_enforcement=mode)))


def on_plan(rt_url: str, plan: str, work: Any, *, used: int | None = None) -> Any:
    """Run `work(conn)` as a new company that is on `plan`. `used` stands in for how many agent identities it already holds."""
    tenant = uid()

    async def go() -> Any:
        async with engine(rt_url) as eng:
            async with tenant_transaction(eng, ctx(tenant)) as c:
                await store.set_entitlement(
                    c,
                    tenant_id=tenant,
                    plan_code=plan,
                    price_book_id=None,
                    actor=uid(),
                    now=datetime.now(UTC),
                )
            async with tenant_transaction(eng, ctx(tenant)) as c:
                if used is None:
                    return await work(c)

                async def held(_conn: Any) -> int:
                    return used

                original = agent_store.count_live
                agent_store.count_live = held  # type: ignore[assignment]
                try:
                    return await work(c)
                finally:
                    agent_store.count_live = original  # type: ignore[assignment]

    return asyncio.run(go())


def refused(rt_url: str, plan: str, work: Any, **kw: Any) -> ZidError | None:
    async def attempt(c: Any) -> ZidError | None:
        try:
            await work(c)
        except ZidError as e:
            return e
        return None

    return on_plan(rt_url, plan, attempt, **kw)  # type: ignore[no-any-return]


@pytest.fixture
def matrix_enforced(monkeypatch: pytest.MonkeyPatch) -> None:
    """The owners' switch: band_matrix_enforcement = ENFORCE."""
    real = resolver.band_matrix()
    monkeypatch.setattr(resolver, "band_matrix", lambda: replace(real, enforcement="ENFORCE"))


def IDENTITY(c: Any) -> Any:
    return agents_api._identity_plan(c, request(), new_identity=True)


def ACTIVATE(c: Any) -> Any:
    return agents_api._identity_plan(c, request(), new_identity=False)


def GOVERN(c: Any) -> Any:
    return governance_api._governance_plan(c, request())


def READINESS(c: Any) -> Any:
    return readiness_api._readiness_plan(c, request())


ALL = (IDENTITY, ACTIVATE, GOVERN, READINESS)


# ----------------------------------------------------------------------------------------- today: the catalogue decides, the matrix only reports


def test_today_launch_is_refused_every_agent_feature(rt_url: str) -> None:
    for gate in ALL:
        e = refused(rt_url, "LAUNCH", gate, used=0)
        assert e is not None and e.code == "ENTITLEMENT_REQUIRED" and e.http_status == 402, (
            gate.__name__
        )


def test_launch_keeps_service_identities_even_though_it_has_no_agent_identities(
    rt_url: str,
) -> None:
    """Service identities (M2M) are Launch and above in the record. They share no capability with agent identities, so refusing agents must never refuse them."""

    async def service_identity(c: Any) -> None:
        await resolver.require_feature(
            c, "standard.service-identities-m2m-management", enforcement="enforce"
        )

    assert refused(rt_url, "LAUNCH", service_identity) is None
    assert refused(rt_url, "BUSINESS", service_identity) is None


def test_today_developer_is_refused_every_agent_feature(rt_url: str) -> None:
    for gate in ALL:
        e = refused(rt_url, "DEVELOPER", gate, used=0)
        assert e is not None and e.code == "ENTITLEMENT_REQUIRED", gate.__name__


def test_today_business_has_every_agent_feature(rt_url: str) -> None:
    for gate in ALL:
        assert refused(rt_url, "BUSINESS", gate, used=0) is None, gate.__name__


def test_today_scale_has_everything(rt_url: str) -> None:
    for gate in ALL:
        assert refused(rt_url, "SCALE", gate, used=0) is None, gate.__name__


def test_today_enterprise_has_every_agent_feature_with_no_count_limit(
    rt_url: str,
) -> None:
    for gate in ALL:  # the accepted Enterprise price is the contract (commercial_0056)
        assert refused(rt_url, "ENTERPRISE", gate, used=999) is None, gate.__name__


# ----------------------------------------------------------------------------------------- the owners switch the matrix to ENFORCE


def test_enforced_developer_and_launch_have_no_agent_features(
    rt_url: str, matrix_enforced: None
) -> None:
    for plan in ("DEVELOPER", "LAUNCH"):
        for gate in ALL:
            e = refused(rt_url, plan, gate, used=0)
            assert e is not None and e.code == "ENTITLEMENT_REQUIRED", (plan, gate.__name__)


def test_enforced_matrix_gives_business_every_agent_feature(
    rt_url: str, matrix_enforced: None
) -> None:
    for gate in ALL:
        assert refused(rt_url, "BUSINESS", gate, used=0) is None, gate.__name__


def test_enforced_scale_has_everything_including_governance(
    rt_url: str, matrix_enforced: None
) -> None:
    for gate in ALL:
        assert refused(rt_url, "SCALE", gate, used=0) is None, gate.__name__


# ----------------------------------------------------------------------------------------- the included number of agent identities


def test_the_included_number_of_agent_identities_is_the_limit(rt_url: str) -> None:
    assert refused(rt_url, "BUSINESS", IDENTITY, used=4) is None  # the 5th
    over = refused(rt_url, "BUSINESS", IDENTITY, used=5)  # the 6th
    assert over is not None and over.code == "ENTITLEMENT_REQUIRED"
    assert refused(rt_url, "SCALE", IDENTITY, used=24) is None
    assert refused(rt_url, "SCALE", IDENTITY, used=25) is not None
    # recording an activation check creates no identity, so it is not held to the number
    assert refused(rt_url, "BUSINESS", ACTIVATE, used=5) is None


def test_in_shadow_mode_nothing_is_refused_it_is_only_reported(
    rt_url: str, matrix_enforced: None
) -> None:
    async def shadow(c: Any) -> None:
        await agents_api._identity_plan(c, request("shadow"), new_identity=True)
        await governance_api._governance_plan(c, request("shadow"))
        await readiness_api._readiness_plan(c, request("shadow"))

    assert refused(rt_url, "LAUNCH", shadow, used=999) is None


def test_the_estate_carries_the_agent_rows_of_the_record(rt_url: str) -> None:
    async def read() -> dict[tuple[str, str], tuple[str, int | None]]:
        async with engine(rt_url) as eng, eng.begin() as c:
            rows = (
                await c.execute(
                    text(
                        "SELECT capability_key, plan_code, mode, included_count FROM commercial.plan_capability WHERE capability_key IN ('agent_principal', 'agent_identity', 'agent_governance')"
                    )
                )
            ).all()
            return {(r.capability_key, r.plan_code): (r.mode, r.included_count) for r in rows}

    got = asyncio.run(read())
    assert [
        got[("agent_identity", p)]
        for p in ("DEVELOPER", "LAUNCH", "BUSINESS", "SCALE", "ENTERPRISE")
    ] == [
        ("NONE", None),
        ("NONE", None),
        ("METERED", 5),
        ("METERED", 25),
        ("METERED", None),
    ]
    assert [
        got[("agent_governance", p)][0]
        for p in ("DEVELOPER", "LAUNCH", "BUSINESS", "SCALE", "ENTERPRISE")
    ] == ["NONE", "NONE", "INCLUDED", "INCLUDED", "INCLUDED"]
    assert got[("agent_principal", "LAUNCH")][0] == "METERED", (
        "service identities stay available from Launch"
    )


def test_the_count_is_every_identity_that_is_not_revoked_or_retired(
    rt_url: str, owner_url: str
) -> None:
    w = World(rt_url, owner_url).start()

    async def count(c: Any) -> int:
        return await agent_store.count_live(c)

    before = w.db(count)
    assert before == 3  # the reviewer agent and the two executing agents the fixture registers

    async def revoke() -> None:
        async with engine(owner_url) as eng, eng.begin() as c:
            await c.execute(
                text(
                    "UPDATE agent.agent_profile SET status = 'REVOKED' WHERE agent_principal_id = :a"
                ),
                {"a": uuid.UUID(w.exec_orphan)},
            )

    asyncio.run(revoke())
    assert w.db(count) == before - 1  # a revoked identity frees its place


# ----------------------------------------------------------------------------------------- which routes are gated


GOVERNANCE_SOURCE = Path(governance_api.__file__)
AGENTS_SOURCE = Path(agents_api.__file__)
READINESS_SOURCE = Path(readiness_api.__file__)


def _calls(path: Path, handler: str, name: str) -> bool:
    tree = ast.parse(path.read_text(encoding="utf-8"))
    for node in ast.walk(tree):
        if isinstance(node, ast.AsyncFunctionDef) and node.name == handler:
            return any(isinstance(n, ast.Name) and n.id == name for n in ast.walk(node))
    raise AssertionError(f"no handler {handler}")


def test_the_management_routes_are_gated_and_the_safety_routes_never_are() -> None:
    for handler in (
        "put_baseline",
        "give_slot",
        "apply_request",
        "draft",
        "change_request",
        "set_budget",
        "adjust",
    ):
        assert _calls(GOVERNANCE_SOURCE, handler, "_governance_plan"), handler
    # take_slot is here too: a downgraded company can still remove a signer
    for safety in ("pause_agent", "pause_company", "request_restore", "take_slot"):
        assert not _calls(GOVERNANCE_SOURCE, safety, "_governance_plan"), (
            f"{safety} must never be behind a plan"
        )
    # while an agent runs it must still be able to start, report and release its own work
    for runtime in (
        "start_run",
        "run_progress",
        "run_finish",
        "reserve_budget",
        "settle_reservation",
        "release_reservation",
    ):
        assert not _calls(GOVERNANCE_SOURCE, runtime, "_governance_plan"), runtime
    for handler in ("register_agent", "register_child", "attest"):
        assert _calls(AGENTS_SOURCE, handler, "_identity_plan"), handler
    for stop in ("suspend_agent", "revoke_agent", "retire_agent"):
        assert not _calls(AGENTS_SOURCE, stop, "_identity_plan"), (
            f"{stop} must never be behind a plan"
        )


def test_the_readiness_agent_is_gated_to_set_up_and_to_run_but_never_to_stop_or_read() -> None:
    for handler in ("create_setup", "start_run"):
        assert _calls(READINESS_SOURCE, handler, "_readiness_plan"), handler
    for open_handler in ("list_setups", "read_setup", "resume"):
        assert not _calls(READINESS_SOURCE, open_handler, "_readiness_plan"), (
            f"{open_handler} must not need the plan"
        )


# ----------------------------------------------------------------------------------------- CR-201: what a plan with agents needs to run them


def SWITCH_ON(c: Any) -> Any:
    return agents_api._activation_plan(c, request())


def test_an_agent_is_not_switched_on_while_the_company_holds_more_than_the_plan_includes(
    rt_url: str,
) -> None:
    assert refused(rt_url, "BUSINESS", SWITCH_ON, used=5) is None  # at the number
    e = refused(rt_url, "BUSINESS", SWITCH_ON, used=6)  # moved down from a larger plan
    assert e is not None and e.code == "ENTITLEMENT_REQUIRED"


def test_two_registrations_cannot_count_at_the_same_time(rt_url: str) -> None:
    tenant = uid()

    async def go() -> None:
        async with engine(rt_url) as eng, tenant_transaction(eng, ctx(tenant)) as first:
            await agent_store.lock_identity_count(first)
            async with tenant_transaction(eng, ctx(tenant)) as second:
                await second.execute(text("SET LOCAL lock_timeout = '500ms'"))
                with pytest.raises(DBAPIError):
                    await agent_store.lock_identity_count(second)

    asyncio.run(go())
