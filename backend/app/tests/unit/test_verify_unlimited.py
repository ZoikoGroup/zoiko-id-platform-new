"""The pure rules of unlimited identity verification (CR-210)."""

from __future__ import annotations

from datetime import UTC, date, datetime
from typing import Any

import pytest
from zid_platform.modules.verify_api.domain import unlimited as u
from zid_platform.modules.verify_api.domain.model import PartnerError

NOW = datetime(2026, 3, 15, 12, tzinfo=UTC)


def row(**kw: Any) -> dict[str, Any]:
    return {"granted_at": NOW, "revoked_at": None, **kw}


@pytest.mark.parametrize("reason", ["short", " " * 20, "x" * 501])
def test_a_grant_needs_a_reason(reason: str) -> None:
    with pytest.raises(PartnerError):
        u.check_grant(reason)


def test_it_stays_in_force_until_it_is_taken_away() -> None:
    assert u.in_force(row(granted_at=datetime(2000, 1, 1, tzinfo=UTC)))
    assert not u.in_force(row(revoked_at=NOW))
    assert not u.in_force(None)


def test_every_month_it_touches_is_not_charged() -> None:
    open_ended = row()
    assert not u.covers_month(open_ended, date(2026, 2, 1), date(2026, 3, 1))
    assert u.covers_month(open_ended, date(2026, 3, 1), date(2026, 4, 1))
    assert u.covers_month(open_ended, date(2036, 1, 1), date(2036, 2, 1))
    taken = row(revoked_at=datetime(2026, 5, 2, tzinfo=UTC))
    assert u.covers_month(taken, date(2026, 5, 1), date(2026, 6, 1))
    assert not u.covers_month(taken, date(2026, 6, 1), date(2026, 7, 1))
