"""Which decision revision a customer's system actually uses (ZID Project Closure and Engineering Addendum, A02). Pure domain.

A delivered webhook proves delivery only. A receipt is the customer's own statement that its system committed one decision revision. It is recorded as the partner's assertion, never as
something the platform observed. Only APPLIED for the current revision closes the check; a later correction reopens it. Silence never means applied.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime, timedelta

APPLIED, FAILED = "APPLIED", "FAILED"
OUTCOMES = (APPLIED, FAILED)

# dispositions of one receipt
ACCEPTED = "ACCEPTED"  # about the current revision
STALE = "STALE"  # about an earlier revision: kept as evidence, closes nothing
FUTURE_REVISION = "FUTURE_REVISION"  # quarantined: that revision does not exist
UNKNOWN_EVENT = "UNKNOWN_EVENT"  # quarantined: the event named was never delivered to this company
CONFLICT = "CONFLICT"  # quarantined: FAILED after APPLIED for the same revision
QUARANTINED = (FUTURE_REVISION, UNKNOWN_EVENT, CONFLICT)


@dataclass(frozen=True)
class Receipt:
    applied_revision: int
    outcome: str
    disposition: str


def disposition(
    current: int, held: Sequence[Receipt], revision: int, outcome: str, *, event_known: bool
) -> str:
    for r in held:  # the same statement delivered again keeps the answer it was first given
        if (r.applied_revision, r.outcome) == (
            revision,
            outcome,
        ) and r.disposition not in QUARANTINED:
            return r.disposition
    if revision > current:
        return FUTURE_REVISION
    if not event_known:
        return UNKNOWN_EVENT
    if outcome == FAILED and any(
        r.applied_revision == revision and r.outcome == APPLIED and r.disposition not in QUARANTINED
        for r in held
    ):
        return CONFLICT
    return ACCEPTED if revision == current else STALE


def confirmed_revision(held: Sequence[Receipt]) -> int | None:
    """The highest revision the customer has said it applied. A late older receipt never lowers it."""
    applied = [
        r.applied_revision
        for r in held
        if r.outcome == APPLIED and r.disposition not in QUARANTINED
    ]
    return max(applied) if applied else None


def due_at(
    decided_at: datetime, confirm_within_hours: int | None, required_since: datetime | None
) -> datetime | None:
    """None when no confirmation was agreed for this decision. A requirement never applies to a decision made before it."""
    if not confirm_within_hours or required_since is None or decided_at < required_since:
        return None
    return decided_at + timedelta(hours=confirm_within_hours)


def state(current: int, held: Sequence[Receipt], *, due: datetime | None, now: datetime) -> str:
    """APPLIED, or one of the open states: CONFLICT, FAILED, OVERDUE, UNKNOWN."""
    if any(r.disposition == CONFLICT and r.applied_revision == current for r in held):
        return CONFLICT
    if confirmed_revision(held) == current:
        return APPLIED
    if due is not None and now > due:
        return "OVERDUE"
    if any(
        r.outcome == FAILED and r.applied_revision == current and r.disposition == ACCEPTED
        for r in held
    ):
        return FAILED
    return "UNKNOWN"
