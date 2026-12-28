"""The identity-verification price of each plan tier, set by an operator (verify_api_0021), against the real database.

The three starting prices are the pricing page's. An operator changes a tier by adding a NEW row: the newest row is the price in force, the earlier ones are the history, and no row is ever edited or
deleted. The public price table and its estimate follow the change at once. Only the operator scope may write.
"""

from __future__ import annotations

import asyncio
import uuid
from typing import Any

import pytest
from conftest import engine
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError
from zid_platform.modules.verify_api.application import people_tier_service as svc
from zid_platform.modules.verify_api.domain import people_prices as pp
from zid_platform.modules.verify_api.domain.model import PartnerError
from zid_platform.modules.verify_api.infrastructure import people_price_register as register
from zid_platform.modules.verify_api.infrastructure.go_live_store import operator_scope

OPERATOR = str(uuid.uuid4())


def run(url: str, work: Any) -> Any:
    async def go() -> Any:
        async with engine(url) as eng:
            return await work(eng)

    return asyncio.run(go())


def test_the_three_tiers_start_at_the_pricing_pages_prices_and_enterprise_has_none(
    rt_url: str,
) -> None:
    async def work(eng: Any) -> dict[str, Any]:
        async with eng.begin() as c:  # anyone may read the prices
            return await svc.view(c)

    seen = run(rt_url, work)
    assert [t["tier"] for t in seen["tiers"]] == ["essentials", "business", "advanced"]
    assert seen["enterprise"] == {"tier": "enterprise", "name": "Enterprise", "custom": True}
    first = {
        r["tier"]: (r["charge"], r["minimum_monthly"])
        for r in seen["history"]
        if r["set_by"] is None
    }
    assert first == {
        "essentials": ("0.950000", "49.00"),
        "business": ("1.290000", "149.00"),
        "advanced": ("1.790000", "299.00"),
    }


def test_a_change_is_a_new_row_the_public_table_follows_and_history_is_kept(rt_url: str) -> None:
    async def work(eng: Any) -> tuple[dict[str, Any], dict[str, Any], pp.Table]:
        async with eng.begin() as c:
            before = await svc.view(c)
        async with eng.begin() as c, operator_scope(c):
            made = await svc.set_price(
                c,
                OPERATOR,
                "business",
                {"charge": "1.35", "minimum_monthly": "159", "note": "test change"},
            )
        async with eng.begin() as c:
            after = await svc.view(c)
            table = await svc.table(c, register.table())
        assert made["charge"] == "1.350000" and made["set_by"] == OPERATOR
        return before, after, table

    before, after, table = run(rt_url, work)
    now = {t["tier"]: t for t in after["tiers"]}
    assert (
        now["business"]["charge"],
        now["business"]["minimum_monthly"],
        now["business"]["set_by"],
    ) == ("1.350000", "159.00", OPERATOR)
    assert len(after["history"]) == len(before["history"]) + 1  # the earlier price is still there
    assert {t["tier"]: t["charge"] for t in after["tiers"] if t["tier"] != "business"} == {
        t["tier"]: t["charge"] for t in before["tiers"] if t["tier"] != "business"
    }
    assert table.status == "OPERATOR_SET" and table.plans["enterprise"].custom
    assert (
        pp.estimate(table, "business", 600)["total"] == "810.00"
    )  # 600 x 1.35 is above the 159 minimum
    assert pp.estimate(table, "business", 10)["minimum_applied"] is True


def test_a_price_row_is_never_edited_or_deleted_and_only_the_operator_writes(rt_url: str) -> None:
    async def seen(eng: Any) -> list[tuple[Any, Any, Any]]:
        async with eng.begin() as c:
            return [
                (h["price_id"], h["charge"], h["minimum_monthly"])
                for h in (await svc.view(c))["history"]
            ]

    async def attempt(eng: Any, sql: str) -> None:
        try:  # refused by a rule, or filtered to no rows by row-level security: either way nothing changes
            async with eng.begin() as c, operator_scope(c):
                await c.execute(text(sql))
        except DBAPIError:
            pass

    async def work(eng: Any) -> None:
        before = await seen(eng)
        await attempt(eng, "UPDATE verify.people_tier_price SET charge = 0.01")
        await attempt(eng, "DELETE FROM verify.people_tier_price")
        assert await seen(eng) == before and before
        with pytest.raises(DBAPIError):  # a company (no operator scope) cannot write
            async with eng.begin() as c:
                await svc.set_price(
                    c, OPERATOR, "advanced", {"charge": "1.80", "minimum_monthly": "300"}
                )
        assert await seen(eng) == before

    run(rt_url, work)


@pytest.mark.parametrize(
    ("tier", "body", "code"),
    [
        ("gold", {"charge": "1", "minimum_monthly": "1"}, "PLAN_UNKNOWN"),
        ("enterprise", {"charge": "1", "minimum_monthly": "1"}, "PLAN_UNKNOWN"),
        ("business", {"charge": "0", "minimum_monthly": "1"}, "VALIDATION_FAILED"),
        ("business", {"charge": "-1", "minimum_monthly": "1"}, "VALIDATION_FAILED"),
        ("business", {"charge": 1.29, "minimum_monthly": "1"}, "VALIDATION_FAILED"),
        ("business", {"charge": "abc", "minimum_monthly": "1"}, "VALIDATION_FAILED"),
        ("business", {"charge": "1.0000001", "minimum_monthly": "1"}, "VALIDATION_FAILED"),
        ("business", {"charge": "1", "minimum_monthly": "1.005"}, "VALIDATION_FAILED"),
        ("business", {"charge": "1", "minimum_monthly": "-5"}, "VALIDATION_FAILED"),
        ("business", {"charge": "100001", "minimum_monthly": "1"}, "VALIDATION_FAILED"),
        (
            "business",
            {"charge": "1", "minimum_monthly": "1", "currency": "ZZZ"},
            "VALIDATION_FAILED",
        ),
    ],
)
def test_a_wrong_price_is_refused_with_a_reason(tier: str, body: dict[str, Any], code: str) -> None:
    with pytest.raises(PartnerError) as e:
        svc.check(tier, body, default_currency="USD")
    assert e.value.code == code
