"""Which decision revision a customer's system uses (Closure and Engineering Addendum A02: A02.1 to A02.3)."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from itertools import permutations

from zid_platform.modules.verify_api.domain import application_receipts as r

NOW = datetime(2026, 12, 29, 12, 0, tzinfo=UTC)


def take(
    current: int, held: list[r.Receipt], revision: int, outcome: str = r.APPLIED, known: bool = True
) -> str:
    """What the service does: judge the statement and keep it once."""
    disposition = r.disposition(current, held, revision, outcome, event_known=known)
    receipt = r.Receipt(revision, outcome, disposition)
    if receipt not in held:
        held.append(receipt)
    return disposition


def test_a02_1_every_arrival_order_of_revisions_1_1_2_3_ends_at_3() -> None:
    orders = sorted(set(permutations((1, 1, 2, 3))))
    assert len(orders) == 12
    for order in orders:
        held: list[r.Receipt] = []
        for revision in order:
            take(3, held, revision)
        assert r.confirmed_revision(held) == 3, order
        assert r.state(3, held, due=None, now=NOW) == r.APPLIED, order
        assert len(held) == 3, order  # the repeat added nothing


def test_a02_2_delivery_without_a_receipt_stays_unknown_and_a_replay_converges_once() -> None:
    held: list[r.Receipt] = []
    assert r.state(1, held, due=None, now=NOW) == "UNKNOWN"
    assert r.state(1, held, due=NOW - timedelta(hours=1), now=NOW) == "OVERDUE"
    take(1, held, 1)
    take(1, held, 1)
    assert len(held) == 1 and r.state(1, held, due=NOW - timedelta(hours=1), now=NOW) == r.APPLIED
    assert r.state(2, held, due=None, now=NOW) == "UNKNOWN"  # a later correction reopens the check


def test_a02_3_an_older_future_unknown_or_conflicting_statement_clears_nothing() -> None:
    held: list[r.Receipt] = []
    assert take(2, held, 1) == r.STALE
    assert take(2, held, 5) == r.FUTURE_REVISION
    assert take(2, held, 2, known=False) == r.UNKNOWN_EVENT
    assert r.state(2, held, due=None, now=NOW) == "UNKNOWN" and r.confirmed_revision(held) == 1
    assert take(2, held, 2, r.FAILED) == r.ACCEPTED
    assert r.state(2, held, due=None, now=NOW) == r.FAILED
    assert take(2, held, 2) == r.ACCEPTED  # a retry that worked
    assert r.state(2, held, due=None, now=NOW) == r.APPLIED
    assert take(2, held, 2, r.FAILED) == r.ACCEPTED  # the same statement as before: nothing new
    other: list[r.Receipt] = []
    take(1, other, 1)
    assert take(1, other, 1, r.FAILED) == r.CONFLICT
    assert r.state(1, other, due=None, now=NOW) == r.CONFLICT


def test_a_deadline_applies_only_to_decisions_made_after_the_agreement() -> None:
    assert r.due_at(NOW, None, None) is None
    assert r.due_at(NOW - timedelta(days=1), 24, NOW) is None
    assert r.due_at(NOW, 24, NOW) == NOW + timedelta(hours=24)
