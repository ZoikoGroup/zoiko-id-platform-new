"""One operator signs every role of the finance policy and the pricing page (CR-195), against the real database.

Both tables key a signature on the signer, so one person cannot fill two roles. With the setting on, each role is recorded under its own
stand-in (`single_operator.for_role`); the real operator stays the actor in the change log."""

from __future__ import annotations

from collections.abc import Iterator
from typing import Any

import pytest
from test_market_release_pg import _run
from zid_platform import single_operator
from zid_platform.modules.commercial.application import finance_service, pricing_governance
from zid_platform.modules.commercial.infrastructure import finance_config, pricing_page_config
from zid_platform.modules.operator_access.application import service

OPERATOR = "00000000-0000-4000-8000-000000000a02"


@pytest.fixture(autouse=True)
def _reset() -> Iterator[None]:
    service.configure_direct_mode(False)
    yield
    service.configure_direct_mode(False)


def test_one_operator_signs_the_finance_policy_as_founder_and_cfo(rt_url: str) -> None:
    service.configure_direct_mode(False, single_approver=True)

    async def work(c: Any) -> dict[str, Any]:
        before = {s["role"] for s in (await finance_service.policy_state(c))["signatures"]}
        if before >= {"FOUNDER", "CFO"}:
            pytest.skip("another test in this run already signed this version of the policy")
        await finance_service.sign_policy(
            c, signer=OPERATOR, content_hash=finance_config.finance_policy().content_hash
        )
        return await finance_service.policy_state(c)

    state = _run(rt_url, work)
    assert {s["role"] for s in state["signatures"]} == {"FOUNDER", "CFO"}


def test_one_operator_signs_the_pricing_page_as_founder_and_cco(rt_url: str) -> None:
    service.configure_direct_mode(False, single_approver=True)
    assert single_operator.enabled()

    async def work(c: Any) -> dict[str, Any]:
        if not (await pricing_governance.page_state(c))["missing"]:
            pytest.skip("another test in this run already signed this version of the page")
        return await pricing_governance.sign_page(
            c, signer=OPERATOR, shown_hash=pricing_page_config.content_hash()
        )

    state = _run(rt_url, work)
    assert state["status"] == "APPROVED" and not state["missing"]
