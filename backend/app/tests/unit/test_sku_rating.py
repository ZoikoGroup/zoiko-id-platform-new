"""The directive's monthly formula on the real staged prices, and the country-to-market mapping."""

from __future__ import annotations

from decimal import Decimal

import pytest
from zid_platform.modules.commercial.domain import rate_directive as directive
from zid_platform.modules.commercial.domain import sku_rating as rating
from zid_platform.modules.commercial.infrastructure.rate_directive_config import (
    directive_book,
    directive_markets,
    directive_skus,
)

D = Decimal


def market(m: str):  # type: ignore[no-untyped-def]
    skus = directive_skus()
    rates = {r.sku: r for r, _ in directive.lines_for(skus, directive_book(), [m])}
    return rates, {k: v.charge_type for k, v in skus.items()}


def test_the_minimum_is_a_floor_and_usage_above_it_is_not_topped_up() -> None:
    rates, kinds = market("US")
    # 500 standard checks at 0.95 = 475, above the 49 minimum: nothing is added for the minimum
    over = rating.estimate(rates, kinds, volumes={"IDV-STD": 500}, floor_sku="PLAN-ESS")
    assert over.m_usage == D("475.00") and over.shortfall == 0 and over.total == D("475.00")
    assert [x.kind for x in over.lines] == ["USAGE_M"]
    # 10 checks = 9.50, so the shortfall to 49 is its own line and the month is exactly 49
    under = rating.estimate(rates, kinds, volumes={"IDV-STD": 10}, floor_sku="PLAN-ESS")
    assert under.shortfall == D("39.50") and under.total == D("49.00")
    assert [x.kind for x in under.lines] == ["USAGE_M", "FLOOR_SHORTFALL"]


def test_an_infrastructure_option_charges_only_the_decisions_above_those_included() -> None:
    rates, kinds = market("US")
    within = rating.estimate(
        rates, kinds, volumes={}, infrastructure="INFRA-START", decisions=9_000
    )
    assert within.total == D("299.00") and [x.kind for x in within.lines] == ["INFRA_FEE"]
    above = rating.estimate(
        rates, kinds, volumes={}, infrastructure="INFRA-START", decisions=12_000
    )
    assert above.total == D("359.00") and above.lines[-1].units == 2_000  # 2,000 x 0.03
    pro = rating.estimate(rates, kinds, volumes={}, infrastructure="INFRA-PRO", decisions=150_000)
    assert pro.total == D("1499.00")  # 999 + 50,000 x 0.01


def test_decisions_are_never_counted_twice_and_bad_input_is_refused() -> None:
    rates, kinds = market("US")
    with pytest.raises(rating.SkuRatingError) as e:
        rating.estimate(rates, kinds, volumes={"API-DEC": 5}, infrastructure="INFRA-START")
    assert e.value.code == "DECISIONS_DOUBLE_COUNTED"
    for bad, code in (
        ({"NOPE-1": 1}, "SKU_NOT_PRICED"),
        ({"PLAN-ESS": 1}, "SKU_NOT_USAGE"),
        ({"INFRA-START": 1}, "SKU_NOT_USAGE"),
        ({"IDV-STD": -1}, "VOLUME_INVALID"),
    ):
        with pytest.raises(rating.SkuRatingError) as err:
            rating.estimate(rates, kinds, volumes=bad)
        assert err.value.code == code
    with pytest.raises(rating.SkuRatingError) as err:
        rating.estimate(rates, kinds, volumes={}, floor_sku="IDV-STD")
    assert err.value.code == "FLOOR_NOT_PRICED"
    with pytest.raises(rating.SkuRatingError) as err:
        rating.estimate({}, kinds, volumes={})
    assert err.value.code == "MARKET_NOT_PRICED"


def test_a_payers_country_maps_to_a_directive_market_and_nothing_else_is_guessed() -> None:
    m = directive.market_of
    assert [m(c) for c in ("US", "GB", "uk", "DE", "FR", "IE", "IN", "NG", "SG")] == [
        "US",
        "UK",
        "UK",
        "EU",
        "EU",
        "EU",
        "IN",
        "NG",
        "SG",
    ]
    assert m("BR") is None and m("") is None and m(None) is None and m("CH") is None
    # every market the directive prices is reachable from some payer country
    assert set(directive_markets()) == set(directive.OWN_MARKETS) | {"UK", "EU"}


def test_only_the_meters_that_are_exactly_one_sku_feed_the_statement() -> None:
    from zid_platform.modules.commercial.domain import sku_meters

    totals = {
        "VC_ISSUED": 3,
        "VC_PRESENTED": 0,
        "POLICY_DECISION": 12_000,
        "VERIFY_CHECK_COMPLETE": 50,
        "AUTH_EVENT": 9_999,
        "MAH": 2,
    }
    assert sku_meters.usage_by_sku(totals) == {"VC-ISS": 3, "API-DEC": 12_000, "AUTHN-MAU": 2}
    assert set(sku_meters.METER_SKU.values()) <= set(
        directive_skus()
    )  # every mapped SKU exists in the catalogue
