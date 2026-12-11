"""Where a company stands in its identity-verification plan this month (pure arithmetic)."""

from decimal import Decimal as D

from zid_platform.modules.verify_api.domain.plan_standing import standing


def test_nothing_used_the_whole_credit_is_left() -> None:
    s = standing(charge=D("0.95"), minimum=D("49.00"), checks=0)
    assert (
        s["spent"] == D("0.00")
        and s["credit_remaining"] == D("49.00")
        and s["credit_used"] == D("0.00")
    )
    assert (
        s["checks_included"] == 51
        and s["checks_remaining"] == 51
        and s["checks_beyond_credit"] == 0
    )
    assert s["amount_beyond_credit"] == D("0.00") and s["month_charge"] == D("49.00")


def test_part_of_the_credit_used() -> None:
    s = standing(charge=D("0.95"), minimum=D("49.00"), checks=20)
    assert (
        s["spent"] == D("19.00")
        and s["credit_used"] == D("19.00")
        and s["credit_remaining"] == D("30.00")
    )
    assert (
        s["checks_remaining"] == 31
        and s["amount_beyond_credit"] == D("0.00")
        and s["month_charge"] == D("49.00")
    )


def test_exactly_at_the_credit() -> None:
    s = standing(charge=D("1.00"), minimum=D("49.00"), checks=49)
    assert (
        s["credit_remaining"] == D("0.00")
        and s["checks_remaining"] == 0
        and s["checks_beyond_credit"] == 0
    )


def test_beyond_the_credit_is_settled_not_blocked() -> None:
    s = standing(charge=D("0.95"), minimum=D("49.00"), checks=60)
    assert (
        s["spent"] == D("57.00")
        and s["credit_used"] == D("49.00")
        and s["credit_remaining"] == D("0.00")
    )
    assert s["checks_remaining"] == 0 and s["checks_beyond_credit"] == 9
    assert s["amount_beyond_credit"] == D("8.00") and s["month_charge"] == D("57.00")


def test_the_included_count_rounds_down_so_a_check_is_never_promised_that_the_credit_cannot_cover() -> (
    None
):
    s = standing(charge=D("1.29"), minimum=D("149.00"), checks=0)
    assert s["checks_included"] == 115  # 115 x 1.29 = 148.35; a 116th would cost 149.64
    assert D("1.29") * 115 <= D("149.00") < D("1.29") * 116


def test_money_is_rounded_once_to_the_cent() -> None:
    s = standing(charge=D("0.333"), minimum=D("10.00"), checks=3)
    assert s["spent"] == D("1.00")


def test_a_zero_price_gives_no_check_counts_instead_of_dividing_by_zero() -> None:
    s = standing(charge=D(0), minimum=D("49.00"), checks=5)
    assert (
        s["checks_included"] is None
        and s["checks_remaining"] is None
        and s["checks_beyond_credit"] is None
    )
    assert s["credit_remaining"] == D("49.00")
