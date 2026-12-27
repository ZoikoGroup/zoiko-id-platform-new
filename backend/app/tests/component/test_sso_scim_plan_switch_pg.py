"""The SSO and SCIM plan switch (ZID_SSO_SCIM_PLAN_ENFORCEMENT, CR-199), against PostgreSQL.

What these hold: with the switch on `enforce`, a company without the plan cannot add enterprise SSO or a SCIM connection even while the platform-wide switch stays on `shadow`; the plan that has the
feature can; and the console is told the refusal is real, for these two features only.
"""

from __future__ import annotations

import asyncio
import uuid
from datetime import UTC, datetime
from types import SimpleNamespace
from typing import Any

import pytest
from conftest import ctx, engine
from zid_db import tenant_transaction
from zid_errors import ZidError
from zid_platform.modules.commercial.application import entitlement_resolver
from zid_platform.modules.commercial.infrastructure import catalogue_store as store
from zid_platform.modules.commercial.ports import require_entitlement
from zid_platform.modules.federation.api import federation as federation_api
from zid_platform.modules.provisioning.api import scim as scim_api
from zid_platform.settings import Settings

SSO = "advanced.enterprise-sso-saml-oidc-federation"
SCIM = "advanced.scim-automated-provisioning"


def request(*, switch: str) -> Any:
    state = SimpleNamespace(commercial_enforcement="shadow", sso_scim_plan_enforcement=switch)
    return SimpleNamespace(app=SimpleNamespace(state=state))


def on_plan(rt_url: str, plan: str, work: Any) -> Any:
    tenant = str(uuid.uuid4())

    async def go() -> Any:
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
                return await work(c)

    return asyncio.run(go())


def code_for(rt_url: str, plan: str, gate: Any, req: Any) -> str | None:
    async def work(c: Any) -> str | None:
        try:
            await gate(c, req)
        except ZidError as e:
            return e.code
        return None

    return on_plan(rt_url, plan, work)


def test_a_free_company_cannot_add_sso_or_scim(rt_url: str) -> None:
    on = request(switch="enforce")
    for gate in (
        federation_api._plan_allows_another,
        federation_api._plan_allows_sso,
        scim_api._plan_allows_source,
    ):
        assert code_for(rt_url, "DEVELOPER", gate, on) == "ENTITLEMENT_REQUIRED"


def test_only_business_and_scale_have_any(rt_url: str) -> None:
    on = request(switch="enforce")
    for gate in (federation_api._plan_allows_another, scim_api._plan_allows_source):
        assert code_for(rt_url, "LAUNCH", gate, on) == "ENTITLEMENT_REQUIRED"
        assert code_for(rt_url, "BUSINESS", gate, on) is None
        assert code_for(rt_url, "SCALE", gate, on) is None


@pytest.mark.parametrize(("plan", "limit"), [("BUSINESS", 1), ("SCALE", 2)])
def test_the_plan_count_is_a_hard_limit(rt_url: str, plan: str, limit: int) -> None:
    async def work(c: Any) -> None:
        for capability in ("saml_sso", "scim"):
            await require_entitlement(c, capability, used=limit - 1, enforcement="enforce")
            with pytest.raises(ZidError) as refused:
                await require_entitlement(c, capability, used=limit, enforcement="enforce")
            assert refused.value.code == "ENTITLEMENT_REQUIRED"

    on_plan(rt_url, plan, work)


def test_shadow_still_lets_everything_through(rt_url: str) -> None:
    off = request(switch="shadow")
    assert code_for(rt_url, "DEVELOPER", federation_api._plan_allows_another, off) is None
    assert code_for(rt_url, "DEVELOPER", scim_api._plan_allows_source, off) is None


def test_the_console_is_told_which_refusals_are_real(rt_url: str) -> None:
    async def work(c: Any) -> dict[str, Any]:
        return await entitlement_resolver.effective(
            c, enforcement="shadow", feature_modes={SSO: "enforce", SCIM: "enforce"}
        )

    view = on_plan(rt_url, "DEVELOPER", work)
    features = {f["feature"]: f for f in view["features"]}
    assert features[SSO]["enforced"] and not features[SSO]["available"]
    assert features[SCIM]["enforced"] and not features[SCIM]["available"]
    assert not features["advanced.agent-workload-identities"]["enforced"]


def test_the_setting_resolves_inherit_to_the_platform_mode() -> None:
    base = {
        "database_url": "postgresql+asyncpg://x:y@localhost:1/z",
        "token_issuer": "http://i",
        "token_audience": "http://a",
        "public_base_url": "http://a",
    }
    assert Settings(**base, commercial_enforcement="enforce").sso_scim_plan_mode == "enforce"  # type: ignore[arg-type]
    assert (
        Settings(**base, sso_scim_plan_enforcement="enforce").sso_scim_plan_mode == "enforce"  # type: ignore[arg-type]
    )
