"""CR-192: a launch link stays open while the person is doing the check, never past its limit, and an unused or ended link is not revived."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

from zid_platform.modules.verify_api.domain import sessions as s

ISSUED = datetime(2026, 12, 14, 10, 0, tzinfo=UTC)
SESSION_END = ISSUED + timedelta(hours=24)
FIRST_END = ISSUED + s.LAUNCH_TTL
LIMIT = s.launch_limit(ISSUED, SESSION_END)


def minutes(n: int) -> datetime:
    return ISSUED + timedelta(minutes=n)


def test_a_step_gives_another_thirty_minutes() -> None:
    assert s.extended_expiry(minutes(20), FIRST_END, LIMIT, SESSION_END) == minutes(50)


def test_the_link_never_passes_two_hours_after_it_was_issued() -> None:
    assert LIMIT == minutes(120)
    assert s.extended_expiry(minutes(110), minutes(115), LIMIT, SESSION_END) == minutes(120)
    assert s.extended_expiry(minutes(115), minutes(120), LIMIT, SESSION_END) is None


def test_the_link_never_passes_the_end_of_its_session() -> None:
    session_end = minutes(40)
    assert s.launch_limit(ISSUED, session_end) == session_end
    assert s.extended_expiry(minutes(25), FIRST_END, session_end, session_end) == session_end


def test_an_ended_link_is_not_revived() -> None:
    assert s.extended_expiry(FIRST_END, FIRST_END, LIMIT, SESSION_END) is None
    assert s.extended_expiry(minutes(45), FIRST_END, LIMIT, SESSION_END) is None


def test_a_link_issued_before_the_limit_existed_is_left_alone() -> None:
    assert s.extended_expiry(minutes(20), FIRST_END, None, SESSION_END) is None


def test_a_link_is_never_made_shorter() -> None:
    assert s.extended_expiry(minutes(1), minutes(60), LIMIT, SESSION_END) is None
