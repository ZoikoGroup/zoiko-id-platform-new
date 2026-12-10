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
from dataclasses import dataclass, field
from itertools import groupby

TURNS = 3  # how many head turns are asked for; each is followed by a return to the middle
DIRECTIONS = ("left", "right")
VERTICAL = (
    "up",
    "down",
)  # asked only when a deployment turns them on (ZID_VERIFY_LIVENESS_VERTICAL); the sideways turns alone are the default
MIN_FRAMES = 8
MAX_FRAMES = 40
MAX_SECONDS = 40
TURN_AT = 0.15  # nose offset, in eye distances, from the person's own straight position, that counts as turned
CENTRE_WITHIN = 0.08  # and this close counts as straight again
TURN_AT_V = 0.12  # up or down: the nose tip's position between the eye line (0) and the mouth line (1), change from the person's own straight position. Smaller than a sideways turn gives, so a looser engineering value, not a measured one
CENTRE_WITHIN_V = 0.06
MIN_RUN = 2  # a pose seen in fewer consecutive frames is noise
MIN_FACE_SHARE = 0.8  # share of frames that must hold exactly one face
MIN_SAME_PERSON = 0.25  # the lowest similarity any frame may have to the person's straight face (SFace cosine; turned heads score lower than a straight one)

@dataclass(frozen=True, slots=True)
class Thresholds:
    """The tunable numbers of the judge. The defaults read the module constants at the moment one is made, so the platform behaves exactly as it always has; the calibration tool
    (tools/scripts/liveness_calibrate.py) passes its own to ask "what would this recording have done at these values" without changing anything that runs."""

    turn_at: float = field(default_factory=lambda: TURN_AT)
    centre_within: float = field(default_factory=lambda: CENTRE_WITHIN)
    turn_at_v: float = field(default_factory=lambda: TURN_AT_V)
    centre_within_v: float = field(default_factory=lambda: CENTRE_WITHIN_V)
    min_run: int = field(default_factory=lambda: MIN_RUN)
    min_face_share: float = field(default_factory=lambda: MIN_FACE_SHARE)
    min_same_person: float = field(default_factory=lambda: MIN_SAME_PERSON)


REASONS = (
    "LIVENESS_TOO_FEW_FRAMES",
    "LIVENESS_TOO_SLOW",
    "LIVENESS_FACE_LOST",
    "LIVENESS_MULTIPLE_FACES",
    "LIVENESS_SEQUENCE_WRONG",
    "LIVENESS_NOT_SAME_PERSON",
)


def challenge_for(nonce: str, *, vertical: bool = False) -> tuple[str, ...]:
    """The turns asked for, from the one-time capture value: the same value always gives the same order, and nobody knows it before the value is issued.
    With `vertical` off (the default) only left and right are asked, exactly as before; on, up and down join them."""
    pool = DIRECTIONS + VERTICAL if vertical else DIRECTIONS
    digest = hashlib.sha256(("zid-liveness-challenge:" + nonce).encode()).digest()
    return tuple(pool[digest[i] % len(pool)] for i in range(TURNS))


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


def pitch(landmarks: Sequence[tuple[float, float]]) -> float | None:
    """Where the nose tip sits between the eye line (0) and the mouth line (1). Looking up shortens the nose-to-eyes gap more than the mouth's (the nose sticks out further), so the value falls; looking down raises it.
    None when the eyes and mouth are unusably close in the picture."""
    if len(landmarks) < 5:
        return None
    eye_y = (landmarks[0][1] + landmarks[1][1]) / 2.0
    mouth_y = (landmarks[3][1] + landmarks[4][1]) / 2.0
    span = mouth_y - eye_y
    if span < 1e-6:
        return None
    return (landmarks[2][1] - eye_y) / span


def _pose(
    value: float, baseline: float, vertical: tuple[float, float] | None = None, th: Thresholds | None = None
) -> str:
    """One frame's pose. `vertical` is (pitch, the person's straight pitch) and is given only when up or down was asked for; the stronger of the two movements, in units of its own threshold, wins."""
    th = th or Thresholds()
    d = value - baseline
    side = "left" if d >= th.turn_at else "right" if d <= -th.turn_at else None
    if vertical is None:
        if side:
            return side
        return "centre" if abs(d) <= th.centre_within else "between"
    dv = vertical[0] - vertical[1]
    updown = "down" if dv >= th.turn_at_v else "up" if dv <= -th.turn_at_v else None
    if side and updown:
        return side if abs(d) / th.turn_at >= abs(dv) / th.turn_at_v else updown
    if side or updown:
        return side or updown or "between"
    return (
        "centre"
        if abs(d) <= th.centre_within and abs(dv) <= th.centre_within_v
        else "between"
    )


def _runs(labels: Sequence[str], min_run: int | None = None) -> list[str]:
    """Consecutive equal labels become one, a run shorter than MIN_RUN is dropped as noise, and the in-between poses are ignored."""
    kept: list[str] = []
    for label, group in groupby(labels):
        if label != "between" and len(list(group)) >= (MIN_RUN if min_run is None else min_run):
            kept.append(label)
    return [label for label, _ in groupby(kept)]


def evaluate(
    asked: Sequence[str], frames: Sequence[FrameRead], th: Thresholds | None = None
) -> Outcome:
    """Did the person do what was asked, in that order, ending straight, as one face throughout?"""
    th = th or Thresholds()
    reasons: list[str] = []
    if not MIN_FRAMES <= len(frames) <= MAX_FRAMES:
        return Outcome(False, ("LIVENESS_TOO_FEW_FRAMES",))
    ordered = sorted(frames, key=lambda f: f.t_ms)
    if ordered[-1].t_ms - ordered[0].t_ms > MAX_SECONDS * 1000:
        return Outcome(False, ("LIVENESS_TOO_SLOW",))
    if any(f.faces > 1 for f in ordered):
        return Outcome(False, ("LIVENESS_MULTIPLE_FACES",))
    seen = [f for f in ordered if f.faces == 1 and f.landmarks is not None]
    if len(seen) < th.min_face_share * len(ordered):
        return Outcome(False, ("LIVENESS_FACE_LOST",))
    values = [offset(f.landmarks or ()) for f in seen]
    usable = [(f, v) for f, v in zip(seen, values, strict=True) if v is not None]
    if (
        len(usable) < th.min_face_share * len(ordered)
        or len(usable) < MIN_FRAMES * th.min_face_share
    ):
        return Outcome(False, ("LIVENESS_FACE_LOST",))
    start = sorted(v for _, v in usable[:3])
    baseline = start[len(start) // 2]  # the person's own straight position, from their first frames
    use_vertical = any(a in VERTICAL for a in asked)
    pitches = [pitch(f.landmarks or ()) for f, _ in usable]
    if use_vertical:
        if any(p is None for p in pitches):
            return Outcome(False, ("LIVENESS_FACE_LOST",))
        first = sorted(p for p in pitches[:3] if p is not None)
        straight_pitch = first[len(first) // 2]
        poses = [
            _pose(v, baseline, (p, straight_pitch), th)
            for (_, v), p in zip(usable, pitches, strict=True)
            if p is not None
        ]
    else:
        poses = [_pose(v, baseline, None, th) for _, v in usable]
    runs = _runs(poses, th.min_run)
    turns = [r for r in runs if r != "centre"]
    ends_straight = bool(runs) and runs[-1] == "centre"
    if turns != list(asked) or not ends_straight:
        reasons.append("LIVENESS_SEQUENCE_WRONG")
    similar = [f.similarity for f, _ in usable if f.similarity is not None]
    if not similar or min(similar) < th.min_same_person:
        reasons.append("LIVENESS_NOT_SAME_PERSON")
    return Outcome(not reasons, tuple(reasons))
