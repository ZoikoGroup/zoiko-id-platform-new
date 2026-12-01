"""When the access readiness agent reviews on its own (design: docs/specs/daara-remaining-design.md item 2). Pure: no clock, no database.

A schedule is one short text that is part of the setup scope, so turning it on, off or changing it changes the scope digest and needs a new validation and an independent approval,
exactly like changing what the agent reads. `none` is the default and keeps every existing digest as it was.

    none | daily@HH:MM | weekly@D@HH:MM (D = 0 Monday .. 6 Sunday) | monthly@DD@HH:MM (DD = 1..28)    all times UTC

Nothing is more frequent than daily: a tighter rhythm is a policy decision, not a setting.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

NONE = "none"
AUTO_PAUSE_AFTER = 3  # consecutive scheduled runs that ended DENIED or FAILED
PAUSED_AFTER_FAILURES = "SCHEDULE_PAUSED_AFTER_FAILURES"

_TIME = r"(?P<h>[01]\d|2[0-3]):(?P<m>[0-5]\d)"
_DAILY = re.compile(rf"^daily@{_TIME}$")
_WEEKLY = re.compile(rf"^weekly@(?P<d>[0-6])@{_TIME}$")
_MONTHLY = re.compile(rf"^monthly@(?P<d>0[1-9]|1\d|2[0-8])@{_TIME}$")


@dataclass(frozen=True, slots=True)
class Schedule:
    kind: str  # daily | weekly | monthly
    hour: int
    minute: int
    weekday: int | None = None  # weekly
    day: int | None = None  # monthly

    def text(self) -> str:
        at = f"{self.hour:02d}:{self.minute:02d}"
        if self.kind == "daily":
            return f"daily@{at}"
        if self.kind == "weekly":
            return f"weekly@{self.weekday}@{at}"
        return f"monthly@{self.day:02d}@{at}"

    def sentence(self) -> str:
        """The plain words the console shows ("Every Monday at 07:00 UTC")."""
        at = f"{self.hour:02d}:{self.minute:02d} UTC"
        if self.kind == "daily":
            return f"Every day at {at}"
        if self.kind == "weekly":
            days = ("Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday")
            return f"Every {days[self.weekday or 0]} at {at}"
        return f"On day {self.day} of every month at {at}"


def parse(value: str | None) -> Schedule | None:
    """None for `none` (and for no value). A malformed schedule raises ValueError: it is never guessed at."""
    if value is None or value == NONE:
        return None
    for rx, kind in ((_DAILY, "daily"), (_WEEKLY, "weekly"), (_MONTHLY, "monthly")):
        m = rx.match(value)
        if m:
            g = m.groupdict()
            return Schedule(
                kind,
                int(g["h"]),
                int(g["m"]),
                weekday=int(g["d"]) if kind == "weekly" else None,
                day=int(g["d"]) if kind == "monthly" else None,
            )
    raise ValueError("schedule must be none, daily@HH:MM, weekly@D@HH:MM or monthly@DD@HH:MM")


def normalise(value: str | None) -> str:
    sched = parse(value)
    return NONE if sched is None else sched.text()


def next_due(schedule: Schedule, after: datetime) -> datetime:
    """The first slot strictly after `after` (UTC)."""
    t = after.astimezone(UTC)
    at = t.replace(hour=schedule.hour, minute=schedule.minute, second=0, microsecond=0)
    if schedule.kind == "daily":
        return at if at > t else at + timedelta(days=1)
    if schedule.kind == "weekly":
        ahead = ((schedule.weekday or 0) - at.weekday()) % 7
        slot = at + timedelta(days=ahead)
        return slot if slot > t else slot + timedelta(days=7)
    day = schedule.day or 1
    slot = at.replace(day=day)
    if slot > t:
        return slot
    year, month = (t.year + 1, 1) if t.month == 12 else (t.year, t.month + 1)
    return slot.replace(year=year, month=month)


def slot_key(setup_id: str, due: datetime) -> str:
    """The idempotency key of one slot, so a retry or a second worker never starts the same slot twice (8 to 128 characters)."""
    return f"sched:{setup_id}:{due.astimezone(UTC).strftime('%Y%m%dT%H%M')}"
