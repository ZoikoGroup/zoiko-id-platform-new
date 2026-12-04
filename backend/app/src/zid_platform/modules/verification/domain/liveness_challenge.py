"""Instruction-based liveness: the person is told to turn their head in a random order and the platform checks that they did (CR-185). Pure rules, no I/O.

What this is: a challenge. The order is chosen by the server from the one-time capture value, so a photograph cannot satisfy it, and a recording made for an earlier attempt satisfies a new one
only by luck (one in eight with three turns). What it is NOT: a presentation-attack test. A live replay of a matching recording, a deepfake or a 3D mask are not stopped by it, and no laboratory
has tested it. So the result is a lower grade that says "challenge, not independently certified", and a failure is a retake, never an accusation.

How a head turn is read: the face sidecar returns five landmarks per frame (two eyes, nose tip, two mouth corners). The turn is the nose tip's sideways offset from the middle of the eyes, in units
of the distance between the eyes, relative to the person's own first frames, so camera position and face shape cancel out. Positive is the person's LEFT as the camera sees them (the picture is not
mirrored here: the page mirrors only its own preview). The thresholds are engineering values to be tuned on real captures and are not measured results.

The page records ~12-16 frames while it shows one instruction after another ("turn right, then look straight"). The last frame is the straight one and is also the photograph that is matched
to the document.
"""

from __future__ import annotations

import hashlib
from collections.abc import Sequence
from dataclasses import dataclass
from itertools import groupby

TURNS = 3  # how many head turns are asked for; each is followed by a return to the middle
DIRECTIONS = ("left", "right")
MIN_FRAMES = 8
MAX_FRAMES = 40
MAX_SECONDS = 40
TURN_AT = 0.15  # nose offset, in eye distances, from the person's own straight position, that counts as turned
CENTRE_WITHIN = 0.08  # and this close counts as straight again
MIN_RUN = 2  # a pose seen in fewer consecutive frames is noise
MIN_FACE_SHARE = 0.8  # share of frames that must hold exactly one face
MIN_SAME_PERSON = 0.25  # the lowest similarity any frame may have to the person's straight face (SFace cosine; turned heads score lower than a straight one)

REASONS = (
    "LIVENESS_TOO_FEW_FRAMES",
    "LIVENESS_TOO_SLOW",
    "LIVENESS_FACE_LOST",
    "LIVENESS_MULTIPLE_FACES",
    "LIVENESS_SEQUENCE_WRONG",
    "LIVENESS_NOT_SAME_PERSON",
)


def challenge_for(nonce: str) -> tuple[str, ...]:
    """The turns asked for, from the one-time capture value: the same value always gives the same order, and nobody knows it before the value is issued."""
    digest = hashlib.sha256(("zid-liveness-challenge:" + nonce).encode()).digest()
    return tuple(DIRECTIONS[digest[i] % len(DIRECTIONS)] for i in range(TURNS))


@dataclass(frozen=True, slots=True)
class FrameRead:
    """What the face service saw in one frame."""

    t_ms: int
    faces: int
    landmarks: (
        tuple[tuple[float, float], ...] | None
    )  # right eye, left eye, nose tip, right mouth corner, left mouth corner (x, y) when exactly one face
    similarity: float | None  # cosine to the person's straight face, when exactly one face


@dataclass(frozen=True, slots=True)
class Outcome:
    passed: bool
    reasons: tuple[str, ...]


def offset(landmarks: Sequence[tuple[float, float]]) -> float | None:
    """The nose tip's sideways offset from the middle of the eyes, in eye distances. None when the eyes are unusably close."""
    if len(landmarks) < 5:
        return None
    (rx, _), (lx, _), (nx, _) = landmarks[0], landmarks[1], landmarks[2]
    eye = abs(lx - rx)
    if eye < 1e-6:
        return None
    return (nx - (rx + lx) / 2.0) / eye


def _pose(value: float, baseline: float) -> str:
    d = value - baseline
    if d >= TURN_AT:
        return "left"
    if d <= -TURN_AT:
        return "right"
    return "centre" if abs(d) <= CENTRE_WITHIN else "between"


def _runs(labels: Sequence[str]) -> list[str]:
    """Consecutive equal labels become one, a run shorter than MIN_RUN is dropped as noise, and the in-between poses are ignored."""
    kept: list[str] = []
    for label, group in groupby(labels):
        if label != "between" and len(list(group)) >= MIN_RUN:
            kept.append(label)
    return [label for label, _ in groupby(kept)]


def evaluate(asked: Sequence[str], frames: Sequence[FrameRead]) -> Outcome:
    """Did the person do what was asked, in that order, ending straight, as one face throughout?"""
    reasons: list[str] = []
    if not MIN_FRAMES <= len(frames) <= MAX_FRAMES:
        return Outcome(False, ("LIVENESS_TOO_FEW_FRAMES",))
    ordered = sorted(frames, key=lambda f: f.t_ms)
    if ordered[-1].t_ms - ordered[0].t_ms > MAX_SECONDS * 1000:
        return Outcome(False, ("LIVENESS_TOO_SLOW",))
    if any(f.faces > 1 for f in ordered):
        return Outcome(False, ("LIVENESS_MULTIPLE_FACES",))
    seen = [f for f in ordered if f.faces == 1 and f.landmarks is not None]
    if len(seen) < MIN_FACE_SHARE * len(ordered):
        return Outcome(False, ("LIVENESS_FACE_LOST",))
    values = [offset(f.landmarks or ()) for f in seen]
    usable = [(f, v) for f, v in zip(seen, values, strict=True) if v is not None]
    if len(usable) < MIN_FACE_SHARE * len(ordered) or len(usable) < MIN_FRAMES * MIN_FACE_SHARE:
        return Outcome(False, ("LIVENESS_FACE_LOST",))
    start = sorted(v for _, v in usable[:3])
    baseline = start[len(start) // 2]  # the person's own straight position, from their first frames
    runs = _runs([_pose(v, baseline) for _, v in usable])
    turns = [r for r in runs if r != "centre"]
    ends_straight = bool(runs) and runs[-1] == "centre"
    if turns != list(asked) or not ends_straight:
        reasons.append("LIVENESS_SEQUENCE_WRONG")
    similar = [f.similarity for f, _ in usable if f.similarity is not None]
    if not similar or min(similar) < MIN_SAME_PERSON:
        reasons.append("LIVENESS_NOT_SAME_PERSON")
    return Outcome(not reasons, tuple(reasons))
