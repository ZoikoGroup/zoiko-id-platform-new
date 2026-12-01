"""The schedule text and its slots (pure; design: docs/specs/daara-remaining-design.md item 2)."""

from __future__ import annotations

from datetime import UTC, datetime

import pytest
from zid_platform.modules.access_readiness.domain.policy import (
    ReadinessError,
    Scope,
    scope_digest,
    validate_scope,
)
from zid_platform.modules.access_readiness.domain.rules import PURPOSE
from zid_platform.modules.access_readiness.domain.schedule import (
    next_due,
    normalise,
    parse,
    slot_key,
)


def at(y: int, mo: int, d: int, h: int = 0, mi: int = 0) -> datetime:
    return datetime(y, mo, d, h, mi, tzinfo=UTC)


@pytest.mark.parametrize(
    "bad",
    [
        "hourly",
        "daily@25:00",
        "daily@7:00",
        "weekly@7@07:00",
        "monthly@29@07:00",
        "monthly@00@07:00",
        "daily@07:60",
        " daily@07:00",
        "every day",
    ],
)
def test_nothing_malformed_or_more_frequent_than_daily_is_accepted(bad: str) -> None:
    with pytest.raises(ValueError):
        parse(bad)


def test_none_is_no_schedule_and_text_round_trips() -> None:
    assert parse("none") is None and parse(None) is None and normalise("none") == "none"
    for text in ("daily@07:00", "weekly@0@07:30", "monthly@15@23:59"):
        assert parse(text).text() == text  # type: ignore[union-attr]


def test_the_plain_sentence() -> None:
    assert parse("weekly@0@07:00").sentence() == "Every Monday at 07:00 UTC"  # type: ignore[union-attr]
    assert parse("daily@06:05").sentence() == "Every day at 06:05 UTC"  # type: ignore[union-attr]
    assert parse("monthly@01@00:00").sentence() == "On day 1 of every month at 00:00 UTC"  # type: ignore[union-attr]


def test_the_next_slot_is_strictly_after_now() -> None:
    daily = parse("daily@07:00")
    assert daily is not None
    assert next_due(daily, at(2026, 12, 1, 6, 59)) == at(2026, 12, 1, 7, 0)
    assert next_due(daily, at(2026, 12, 1, 7, 0)) == at(
        2026, 12, 2, 7, 0
    )  # never the slot that just started
    weekly = parse("weekly@0@07:00")  # Monday; 1 Dec 2026 is a Tuesday
    assert weekly is not None
    assert next_due(weekly, at(2026, 12, 1, 12)) == at(2026, 12, 7, 7, 0)
    monthly = parse("monthly@15@07:00")
    assert monthly is not None
    assert next_due(monthly, at(2026, 12, 16)) == at(2027, 1, 15, 7, 0)  # across a year end
    assert next_due(monthly, at(2026, 12, 1)) == at(2026, 12, 15, 7, 0)


def test_a_catch_up_after_downtime_lands_on_one_future_slot() -> None:
    daily = parse("daily@07:00")
    assert daily is not None
    assert next_due(daily, at(2026, 12, 4, 9)) == at(
        2026, 12, 5, 7, 0
    )  # three missed days: the next slot is tomorrow, not four runs


def test_the_slot_key_is_stable_and_fits_the_idempotency_key_rule() -> None:
    key = slot_key("0191f0aa-aaaa-7bbb-8ccc-000000000001", at(2026, 12, 1, 7, 0))
    assert key == slot_key("0191f0aa-aaaa-7bbb-8ccc-000000000001", at(2026, 12, 1, 7, 0))
    assert 8 <= len(key) <= 128


def test_the_schedule_is_in_the_digest_only_when_there_is_one() -> None:
    base = Scope(PURPOSE, ("mandates",), 100, 14, "uk-1", False)
    kw = {"agent_id": "a", "blueprint": ("daara", "1"), "allowed_tools": ["t"]}
    plain = scope_digest(validate_scope(base), **kw)
    assert plain == scope_digest(
        validate_scope(Scope(PURPOSE, ("mandates",), 100, 14, "uk-1", False, "none")), **kw
    )  # unchanged for every setup approved before schedules
    daily = scope_digest(
        validate_scope(Scope(PURPOSE, ("mandates",), 100, 14, "uk-1", False, "daily@07:00")), **kw
    )
    weekly = scope_digest(
        validate_scope(Scope(PURPOSE, ("mandates",), 100, 14, "uk-1", False, "weekly@0@07:00")),
        **kw,
    )
    assert (
        len({plain, daily, weekly}) == 3
    )  # turning it on or changing it is a different thing to approve
    with pytest.raises(ReadinessError) as e:
        validate_scope(Scope(PURPOSE, ("mandates",), 100, 14, "uk-1", False, "hourly"))
    assert e.value.code == "SCHEDULE_INVALID"
