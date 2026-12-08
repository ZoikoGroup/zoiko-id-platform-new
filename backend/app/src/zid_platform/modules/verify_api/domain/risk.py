"""A risk summary for one verification: a level and the reasons behind it (CR-197). Pure, no I/O.

It is advice for the people at the company who look at a case. It never changes the outcome, it is not a score of a person (there is no number), and its words say what could not be confirmed, never that someone is
dishonest. Every reason is a fixed rule over facts the platform recorded itself, so it can always be explained to the company and to the person. The rules carry a version, and a result is stored with the version it
was made under: an old case keeps the explanation it had.

Signals this check does not collect are named in `not_available`, so a quiet result is never read as "device and network were checked and are fine"."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

RULES_VERSION = "r1"
LOW, MEDIUM, HIGH, UNKNOWN = "LOW", "MEDIUM", "HIGH", "NOT_ENOUGH_SIGNALS"
LEVELS = (LOW, MEDIUM, HIGH, UNKNOWN)
NOT_AVAILABLE = (
    "DEVICE",
    "NETWORK",
    "DOCUMENT_AUTHENTICITY",
)  # signals Verify API sessions do not carry


@dataclass(frozen=True, slots=True)
class Facts:
    refusals: int = 0  # photographs refused before any decision
    attempts_used: int = 1  # tries spent, the successful or last one included
    face_score: float | None = None
    face_threshold: float | None = None
    near_miss: bool = False
    reasons: tuple[str, ...] = ()  # the reason codes of the decision
    other_sessions_same_reference: int = (
        0  # other sessions of this company that used the same customer reference
    )
    seconds_to_finish: float | None = None


@dataclass(frozen=True, slots=True)
class Rule:
    code: str
    weight: int
    text: str


def _rules(f: Facts) -> list[Rule]:
    out: list[Rule] = []
    if f.refusals >= 4:
        out.append(
            Rule(
                "MANY_REFUSED_PHOTOGRAPHS",
                3,
                f"{f.refusals} photographs were refused before one was checked.",
            )
        )
    elif f.refusals >= 2:
        out.append(
            Rule(
                "REPEATED_REFUSED_PHOTOGRAPHS",
                1,
                f"{f.refusals} photographs were refused before one was checked (the typed name was not on the document, or it could not be read).",
            )
        )
    if f.attempts_used >= 3:
        out.append(Rule("MANY_RETAKES", 1, f"{f.attempts_used} tries were needed."))
    if f.near_miss:
        out.append(
            Rule(
                "FACE_JUST_UNDER_THE_LINE",
                2,
                "The face was just under the matching line and was sent to a person.",
            )
        )
    elif (
        f.face_score is not None
        and f.face_threshold is not None
        and f.face_threshold - f.face_score > 0.1
    ):
        out.append(
            Rule("FACE_WELL_UNDER_THE_LINE", 3, "The face was well under the matching line.")
        )
    if "LIVENESS_NOT_CONFIRMED" in f.reasons:
        out.append(
            Rule("HEAD_TURN_NOT_FOLLOWED", 3, "The head-turn instructions were not followed.")
        )
    if "DOCUMENT_EXPIRED" in f.reasons:
        out.append(Rule("DOCUMENT_EXPIRED", 2, "The document has expired."))
    if "DOCUMENT_UNREADABLE" in f.reasons:
        out.append(Rule("DOCUMENT_UNREADABLE", 1, "The document could not be read reliably."))
    if f.other_sessions_same_reference >= 4:
        out.append(
            Rule(
                "REFERENCE_USED_MANY_TIMES",
                2,
                f"The same customer reference was used in {f.other_sessions_same_reference} other sessions.",
            )
        )
    elif f.other_sessions_same_reference >= 2:
        out.append(
            Rule(
                "REFERENCE_USED_AGAIN",
                1,
                f"The same customer reference was used in {f.other_sessions_same_reference} other sessions.",
            )
        )
    if f.seconds_to_finish is not None and f.seconds_to_finish < 20:
        out.append(
            Rule("FINISHED_UNUSUALLY_FAST", 1, "The whole check was finished in under 20 seconds.")
        )
    return out


def assess(f: Facts) -> dict[str, Any]:
    """The level, and every reason that raised it, heaviest first. `NOT_ENOUGH_SIGNALS` when nothing was measured at all (no face score and no other fact)."""
    rules = sorted(_rules(f), key=lambda r: (-r.weight, r.code))
    total = sum(r.weight for r in rules)
    measured = f.face_score is not None or bool(rules)
    level = UNKNOWN if not measured else HIGH if total >= 4 else MEDIUM if total >= 1 else LOW
    return {
        "rules_version": RULES_VERSION,
        "level": level,
        "reasons": [
            {"code": r.code, "text": r.text, "weight": r.weight} for r in rules
        ],  # the weight is how strongly the reason counts: 1 minor, 2 moderate, 3 strong
        "not_available": list(NOT_AVAILABLE),
    }
