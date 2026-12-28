"""The price directive as rate lines (ZID-COM-PRC-001 V1.0): every SKU in every market becomes a valid line, with the amounts exactly as printed."""

from __future__ import annotations

from decimal import Decimal

import pytest
from zid_platform.modules.commercial.domain import family_rates as rates
from zid_platform.modules.commercial.domain import rate_directive as d
from zid_platform.modules.commercial.infrastructure.rate_directive_config import (
    directive_book,
    directive_markets,
    directive_skus,
)

MARKETS = ("US", "UK", "EU", "IN", "CA", "ZA", "KE", "NG", "AU", "SG")


def _by_key(lines: list[tuple[rates.Rate, str]]) -> dict[tuple[str, str], rates.Rate]:
    return {(r.country, r.sku): r for r, _ in lines}


def test_the_directive_names_ten_markets_and_thirty_six_skus() -> None:
    assert tuple(directive_markets()) == MARKETS
    assert len(directive_skus()) == 36


def test_every_sku_in_every_market_is_a_valid_rate_line() -> None:
    built = d.lines_for(directive_skus(), directive_book())
    assert len(built) == 36 * 10
    for rate, ref in built:
        assert rates.rate_problems(rate) == [], (rate.country, rate.sku)
        assert rate.period == "MONTHLY" and rate.sku and ref.startswith("ZID-COM-PRC-001")
    assert len({(r.country, r.sku) for r, _ in built}) == len(built)


def test_amounts_are_read_exactly_as_printed() -> None:
    by = _by_key(d.lines_for(directive_skus(), directive_book()))
    assert (
        by[("US", "IDV-STD")].unit_amount == Decimal("0.95")
        and by[("US", "IDV-STD")].currency == "USD"
    )
    assert (
        by[("UK", "IDV-STD")].unit_amount == Decimal("0.76")
        and by[("UK", "IDV-STD")].currency == "GBP"
    )
    assert by[("IN", "IDV-STD")].currency == "INR"


def test_a_monthly_minimum_is_a_spend_floor_and_not_a_platform_fee() -> None:
    ess = _by_key(d.lines_for(directive_skus(), directive_book(), ["US"]))[("US", "PLAN-ESS")]
    assert (ess.family, ess.minimum_amount, ess.minimum_model, ess.unit_amount) == (
        "PLAN",
        Decimal("49.00"),
        "FLOOR",
        Decimal(0),
    )
    # the usage 100 x 0.95 = 95 is above the 49 floor, so the floor is not added to it
    std = _by_key(d.lines_for(directive_skus(), directive_book(), ["US"]))[("US", "IDV-STD")]
    assert rates.charge(std, 100).amount == Decimal("95.00")
    assert rates.charge(ess, 10).amount == Decimal("49.00")


def test_an_infrastructure_option_carries_its_included_decisions_and_overage() -> None:
    start = _by_key(d.lines_for(directive_skus(), directive_book(), ["US"]))[("US", "INFRA-START")]
    assert (start.included_units, start.unit_amount, start.minimum_amount, start.minimum_model) == (
        10000,
        Decimal("0.03"),
        Decimal("299.00"),
        "PLATFORM_FEE",
    )
    assert rates.charge(start, 10000).amount == Decimal("299.00")
    assert rates.charge(start, 12000).amount == Decimal("359.00")  # 299 + 2,000 x 0.03
    pro = _by_key(d.lines_for(directive_skus(), directive_book(), ["US"]))[("US", "INFRA-PRO")]
    assert (pro.included_units, pro.unit_amount) == (100000, Decimal("0.01"))


def test_a_sku_with_no_amount_in_a_market_gets_no_line_and_an_unknown_market_is_refused() -> None:
    book = {"markets": {"US": {"currency": "USD"}}, "prices": {"US": {"IDV-STD": "0.95"}}}
    built = d.lines_for(directive_skus(), book)
    assert [r.sku for r, _ in built] == ["IDV-STD"]
    with pytest.raises(d.DirectiveError) as e:
        d.lines_for(directive_skus(), book, ["FR"])
    assert e.value.code == "MARKET_UNKNOWN"


def test_a_zero_or_missing_overage_price_is_refused_not_guessed() -> None:
    book = {"markets": {"US": {"currency": "USD"}}, "prices": {"US": {"INFRA-START": "299.00"}}}
    with pytest.raises(d.DirectiveError) as e:
        d.lines_for(directive_skus(), book)
    assert e.value.code == "OVERAGE_PRICE_MISSING"
    zero = {"markets": {"US": {"currency": "USD"}}, "prices": {"US": {"IDV-STD": "0"}}}
    with pytest.raises(d.DirectiveError) as e2:
        d.lines_for(directive_skus(), zero)
    assert e2.value.code == "AMOUNT_NOT_POSITIVE"
