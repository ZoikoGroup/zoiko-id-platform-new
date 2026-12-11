"""Choosing the head-turn liveness numbers from measurements instead of engineering guesses (CR-185 follow-up). Pure: recorded attempts in, error rates and a recommendation out.

`liveness_challenge` judges one recorded attempt with seven tunable numbers. Today they are engineering values that "are not measured results". This module counts what a candidate set of numbers
does to a set of REAL recordings of two kinds:

    genuine   a person doing exactly what was asked        -> should pass
    attack    someone trying to pass without doing it      -> should fail (a printed photo, a photo on a screen, a video replay, a mask, someone else)

and the two errors a choice of numbers trades off:

    FRR   the share of genuine recordings that failed (a real person sent to retake)
    FAR   the share of attack recordings that passed (an impostor let through)

An attack the judge did not clearly fail is an attack it accepted. A recording whose source is SYNTHETIC (one we generated ourselves) never counts, because how our own generator behaves says nothing about
how a forger behaves. With no attack accepted in n tries the true rate is still only known to be below about 3/n (the "rule of three", 95% confidence), so a recommendation names how many recordings stand
behind it and refuses when there are too few.

What this is not: a presentation-attack certification (ISO/IEC 30107-3 needs an accredited laboratory), and not a statement about live replays, deepfakes or masks unless recordings of those were measured. It
replaces a guess with a measurement on the owner's own set; it never decides what error rate is acceptable. That number is the owners' and is passed in.
"""

from __future__ import annotations

import itertools
import math
from collections import Counter
from collections.abc import Iterable, Sequence
from dataclasses import dataclass, replace

from zid_platform.modules.verification.domain import liveness_challenge as lc

COUNTING_SOURCES = frozenset({"SPECIMEN", "LIVE"})
KNOWN_SOURCES = COUNTING_SOURCES | {"SYNTHETIC"}
DEFAULT_MIN_GENUINE = 30
DEFAULT_MIN_ATTACK = 30


class CalibrationError(ValueError):
    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.code = code


@dataclass(frozen=True, slots=True)
class Recording:
    recording_id: str
    genuine: bool
    attack_kind: str | None  # set exactly when not genuine
    asked: tuple[str, ...]
    frames: tuple[lc.FrameRead, ...]
    source: str  # SPECIMEN | LIVE | SYNTHETIC
    person: str | None = None
    device_model: str | None = None


def check(recordings: Iterable[Recording]) -> list[Recording]:
    """The recordings, or the first reason they cannot be measured."""
    out = list(recordings)
    for r in out:
        if r.source not in KNOWN_SOURCES:
            raise CalibrationError("UNKNOWN_SOURCE")
        if r.genuine and r.attack_kind is not None:
            raise CalibrationError("GENUINE_WITH_ATTACK_KIND")
        if not r.genuine and not r.attack_kind:
            raise CalibrationError("ATTACK_WITHOUT_KIND")
        if not r.asked or any(a not in (*lc.DIRECTIONS, *lc.VERTICAL) for a in r.asked):
            raise CalibrationError("ASKED_SEQUENCE_INVALID")
    return out


def counted(recordings: Iterable[Recording]) -> list[Recording]:
    """Only recordings that are evidence: a synthetic one is never counted."""
    return [r for r in recordings if r.source in COUNTING_SOURCES]


def upper_bound(failures: int, total: int) -> float:
    """A 95% upper bound for a rate seen as `failures` in `total`. Zero seen: the rule of three. Otherwise the Wilson interval's upper end, which stays honest for small counts."""
    if total <= 0:
        return 1.0
    if failures == 0:
        return min(1.0, 3.0 / total)
    z = 1.96
    p = failures / total
    centre = p + z * z / (2 * total)
    margin = z * math.sqrt(p * (1 - p) / total + z * z / (4 * total * total))
    return min(1.0, (centre + margin) / (1 + z * z / total))


@dataclass(frozen=True, slots=True)
class Measurement:
    genuine_total: int
    genuine_passed: int
    attack_total: int
    attack_accepted: int
    attack_by_kind: dict[str, tuple[int, int]]  # kind -> (tried, accepted)
    genuine_failure_reasons: dict[str, int]

    @property
    def frr(self) -> float:
        return 0.0 if self.genuine_total == 0 else 1 - self.genuine_passed / self.genuine_total

    @property
    def far(self) -> float:
        return 0.0 if self.attack_total == 0 else self.attack_accepted / self.attack_total

    @property
    def far_upper(self) -> float:
        return upper_bound(self.attack_accepted, self.attack_total)

    @property
    def worst_kind_far_upper(self) -> float:
        """The highest upper bound over the attack kinds tried: a check proved against one kind of attack says nothing about another."""
        if not self.attack_by_kind:
            return 1.0
        return max(upper_bound(acc, tried) for tried, acc in self.attack_by_kind.values())


def measure(recordings: Sequence[Recording], th: lc.Thresholds) -> Measurement:
    gp = 0
    gt = 0
    at = 0
    aa = 0
    kinds: dict[str, list[int]] = {}
    reasons: Counter[str] = Counter()
    for r in recordings:
        outcome = lc.evaluate(r.asked, r.frames, th)
        if r.genuine:
            gt += 1
            if outcome.passed:
                gp += 1
            else:
                reasons.update(outcome.reasons)
        else:
            at += 1
            slot = kinds.setdefault(r.attack_kind or "", [0, 0])
            slot[0] += 1
            if outcome.passed:
                aa += 1
                slot[1] += 1
    return Measurement(gt, gp, at, aa, {k: (v[0], v[1]) for k, v in kinds.items()}, dict(reasons))


@dataclass(frozen=True, slots=True)
class Row:
    thresholds: lc.Thresholds
    measurement: Measurement


def default_grid(*, vertical: bool) -> list[lc.Thresholds]:
    """The candidate values to try: a coarse grid around today's engineering values. Vertical numbers are swept only when the recordings ask for up or down."""
    turn = (0.08, 0.10, 0.12, 0.15, 0.18, 0.22, 0.26)
    centre = (0.04, 0.06, 0.08, 0.10)
    same = (0.15, 0.20, 0.25, 0.30, 0.35)
    base = lc.Thresholds()
    out: list[lc.Thresholds] = []
    vturn = (0.08, 0.10, 0.12, 0.15, 0.18) if vertical else (base.turn_at_v,)
    vcentre = (0.04, 0.06, 0.08) if vertical else (base.centre_within_v,)
    for t, c, s, tv, cv in itertools.product(turn, centre, same, vturn, vcentre):
        if c >= t:  # "straight again" must be tighter than "turned", or one frame is both
            continue
        out.append(
            replace(
                base,
                turn_at=t,
                centre_within=c,
                min_same_person=s,
                turn_at_v=tv,
                centre_within_v=cv,
            )
        )
    return out


def sweep(
    recordings: Sequence[Recording], grid: Iterable[lc.Thresholds] | None = None
) -> list[Row]:
    evidence = counted(recordings)  # a synthetic recording is never measured
    vertical = any(a in lc.VERTICAL for r in evidence for a in r.asked)
    return [
        Row(th, measure(evidence, th))
        for th in (grid if grid is not None else default_grid(vertical=vertical))
    ]


@dataclass(frozen=True, slots=True)
class Recommendation:
    ok: bool
    reason: str | None  # why there is none
    thresholds: lc.Thresholds | None
    measurement: Measurement | None
    people: int
    devices: int


def recommend(
    rows: Sequence[Row],
    recordings: Sequence[Recording],
    *,
    max_far: float,
    min_genuine: int = DEFAULT_MIN_GENUINE,
    min_attack: int = DEFAULT_MIN_ATTACK,
) -> Recommendation:
    """The candidate with the fewest real people sent to retake whose impostor rate, with 95% confidence, is within `max_far` for EVERY attack kind tried. Refuses on too few recordings."""
    ev = counted(recordings)
    people = len({r.person for r in ev if r.person})
    devices = len({r.device_model for r in ev if r.device_model})
    genuine = sum(1 for r in ev if r.genuine)
    attacks = sum(1 for r in ev if not r.genuine)
    if not 0 < max_far < 1:
        raise CalibrationError("MAX_FAR_INVALID")
    if genuine < min_genuine:
        return Recommendation(False, "TOO_FEW_GENUINE_RECORDINGS", None, None, people, devices)
    if attacks < min_attack:
        return Recommendation(False, "TOO_FEW_ATTACK_RECORDINGS", None, None, people, devices)
    ok = [row for row in rows if row.measurement.worst_kind_far_upper <= max_far]
    if not ok:
        return Recommendation(False, "NO_NUMBERS_MEET_THE_TARGET", None, None, people, devices)
    best = min(
        ok,
        key=lambda row: (row.measurement.frr, row.measurement.far_upper, row.thresholds.turn_at),
    )
    return Recommendation(True, None, best.thresholds, best.measurement, people, devices)
