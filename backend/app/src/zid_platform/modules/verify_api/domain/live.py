"""The live check for a partner's customer (ZID-EXT-IDV-001; docs/specs/verify-api-live-check-product-definition.md; CR-164). Pure rules, no I/O.

What the live check is: a photograph of an identity document and a live photograph of a face, compared by Zoiko iD's own engine (the automatic face route). What it is NOT: it runs no liveness test and does not check
that the document is genuine. So the result carries the lowest grade the platform has, says exactly that, and lists only the checks that ran: the name the person typed was found on the document, and the face on the document matched the live face. It never lists a
document-authenticity or a liveness check.

A face that does not match is never an accusation: the engine cannot tell a different person from a poor photograph, so it is a retake and, after the allowed tries, `inconclusive`, never `not_verified`.
Partners are shown a short fixed list of reasons. Engine codes that would read as an accusation (a manipulated document, an attack on the camera) are folded into a neutral one, so a partner can never be told that
a customer is a fraudster by this check.
"""

from __future__ import annotations

from collections.abc import Collection, Iterable
from dataclasses import dataclass
from enum import StrEnum

from zid_platform.modules.verify_api.domain.model import PartnerError

LIVE_WORKFLOW = "wf_document_selfie"
LIVE_METHOD = "face_match"
CHECK_NAME = "face_match"
NAME_CHECK = "document_name"  # the name typed by the person was found on the document photograph; a capture that fails it is refused before any decision, so it is always a pass here
LIVE_ASSURANCE = {"scheme": "zoikoid-proofing", "level": "FACE_MATCH_NO_LIVENESS"}
LIVE_POLICY_NOTE = "A photograph of the document, the name typed found on it, and a face match. No liveness test, and the document is not checked to be genuine."
CHALLENGE_ASSURANCE = {"scheme": "zoikoid-proofing", "level": "FACE_MATCH_CHALLENGE_LIVENESS"}
CHALLENGE_POLICY_NOTE = "A photograph of the document, the name typed found on it, a face match, and a head-turn challenge. The challenge is not independently certified as a presentation-attack test, and the document is not checked to be genuine."
CHALLENGE_CHECK = "active_liveness"  # the person followed random head-turn instructions, in order, as one face throughout

# the only reasons a partner is ever shown for a live result
PARTNER_REASONS = (
    "LIVENESS_NOT_CONFIRMED",  # first: when the instructions were not followed, that is the thing to tell the person
    "FACE_MATCHES_DOCUMENT_PHOTO",
    "FACE_NOT_FOUND_OR_UNCLEAR",
    "FACE_DOES_NOT_MATCH_DOCUMENT_PHOTO",
    "DOCUMENT_EXPIRED",
    "DOCUMENT_UNREADABLE",
    "ATTEMPTS_USED_UP",
    "ENGINE_UNAVAILABLE",
    "NEAR_MATCH_SENT_FOR_REVIEW",  # the face score was just under the line: a person at the company looks at the photographs (never said as a mismatch)
    "DOCUMENT_SENT_FOR_REVIEW",  # the face matched and the document photograph needs a person to look at it (never said as "edited")
)

DOCUMENT_REVIEW_REASON = "DOCUMENT_SENT_FOR_REVIEW"


def held_for_document(decision: str, engine_reasons: Iterable[str]) -> bool:
    """The engine would have approved but for the edited-document check: it goes to a person."""
    return decision == "REVIEW_REQUIRED" and "DOCUMENT_INTEGRITY_REVIEW" in set(engine_reasons)


# engine code -> the partner-facing reason it is shown as. Anything not here is not shown at all.
_FOLDED: dict[str, str] = {
    "FACE_MATCHES_DOCUMENT_PHOTO_NO_LIVENESS": "FACE_MATCHES_DOCUMENT_PHOTO",
    "FACE_NOT_FOUND_OR_UNCLEAR": "FACE_NOT_FOUND_OR_UNCLEAR",
    "FACE_DOES_NOT_MATCH_DOCUMENT_PHOTO": "FACE_DOES_NOT_MATCH_DOCUMENT_PHOTO",
    "FACE_MATCH_INCONCLUSIVE": "FACE_NOT_FOUND_OR_UNCLEAR",
    "DOCUMENT_EXPIRED": "DOCUMENT_EXPIRED",
    "DOCUMENT_EXPIRED_POLICY_REVIEW": "DOCUMENT_EXPIRED",
    "DOCUMENT_READING_NOT_RELIABLE": "DOCUMENT_UNREADABLE",
    "DOCUMENT_DATE_NOT_ESTABLISHED": "DOCUMENT_UNREADABLE",
    "MRZ_CHECK_DIGITS_FAILED": "DOCUMENT_UNREADABLE",
    "DOCUMENT_MANIPULATION_INDICATED": "DOCUMENT_UNREADABLE",  # never shown as what it says: that would be an accusation
    "CAPTURE_INJECTION_RISK": "DOCUMENT_UNREADABLE",
    "PRESENTATION_ATTACK_DETECTED": "FACE_NOT_FOUND_OR_UNCLEAR",
    # the head-turn challenge (CR-185): never an accusation, only that the instructions were not followed
    "LIVENESS_TOO_FEW_FRAMES": "LIVENESS_NOT_CONFIRMED",
    "LIVENESS_TOO_SLOW": "LIVENESS_NOT_CONFIRMED",
    "LIVENESS_FACE_LOST": "LIVENESS_NOT_CONFIRMED",
    "LIVENESS_MULTIPLE_FACES": "LIVENESS_NOT_CONFIRMED",
    "LIVENESS_SEQUENCE_WRONG": "LIVENESS_NOT_CONFIRMED",
    "LIVENESS_NOT_SAME_PERSON": "LIVENESS_NOT_CONFIRMED",
}


def partner_reasons(engine_reasons: Iterable[str]) -> list[str]:
    """The fixed reasons a partner sees, in a stable order, with nothing the engine said that is not on the list."""
    shown = {_FOLDED[r] for r in engine_reasons if r in _FOLDED}
    return [r for r in PARTNER_REASONS if r in shown]


class Result(StrEnum):
    VERIFIED = "verified"
    RETRY = "retry"
    INCONCLUSIVE = "inconclusive"


@dataclass(frozen=True, slots=True)
class LiveOutcome:
    result: Result
    reasons: tuple[str, ...]


def outcome_of(
    decision: str,
    engine_reasons: Iterable[str],
    *,
    attempts_left: int,
    exhausted: bool = False,
    closed: bool = False,
) -> LiveOutcome:
    """The engine's decision as a result for the partner.

    APPROVED is verified. Anything the engine could not approve is a retake while tries remain and `inconclusive` when they are used up. A rejection, a reviewer referral and an abandoned case are never
    `not_verified`: this check cannot say that a person is not who they claim, only that it could not confirm it."""
    reasons = partner_reasons(engine_reasons)
    if decision == "APPROVED":
        return LiveOutcome(Result.VERIFIED, ("FACE_MATCHES_DOCUMENT_PHOTO",))
    if closed and "DOCUMENT_EXPIRED" in reasons:
        # the engine closed the case on the document's own date: no retake can change that, and the tries were not what ended it
        return LiveOutcome(Result.INCONCLUSIVE, ("DOCUMENT_EXPIRED",))
    if attempts_left > 0 and not exhausted:
        return LiveOutcome(Result.RETRY, tuple(reasons) or ("ENGINE_UNAVAILABLE",))
    final = [r for r in reasons if r != "FACE_MATCHES_DOCUMENT_PHOTO"] + ["ATTEMPTS_USED_UP"]
    return LiveOutcome(Result.INCONCLUSIVE, tuple(final))


def near_miss(
    engine_reasons: Iterable[str], score: float | None, threshold: float | None, band: float
) -> bool:
    """A face that was measured, and fell short by no more than `band`: a person should look, not a retake. Only a measured mismatch counts. An unclear picture, a missing face or a failed head-turn has no score worth
    reviewing, and a band of 0 turns the rule off."""
    if band <= 0 or score is None or threshold is None or score >= threshold:
        return False
    return (
        "FACE_DOES_NOT_MATCH_DOCUMENT_PHOTO" in partner_reasons(engine_reasons)
        and threshold - score <= band
    )


def assurance_for(*, challenge: bool) -> dict[str, str]:
    return dict(CHALLENGE_ASSURANCE if challenge else LIVE_ASSURANCE)


SCORE_KEYS = (
    "score",
    "threshold",
)  # kept on the stored decision for the company's own administrators; never in what its server or webhook receives


def without_score(checks: list[dict[str, str]]) -> list[dict[str, str]]:
    return [{k: v for k, v in c.items() if k not in SCORE_KEYS} for c in checks]


def checks_for(
    result: Result,
    *,
    challenge: str | None = None,
    score: float | None = None,
    threshold: float | None = None,
    name_checked: bool = True,
    review: bool = False,
) -> list[dict[str, str]]:
    """The checks that ran, and only those: the name was on the document (every capture that reaches a decision passed it; absent when the company turned the check off), and the face match."""
    return [
        *([{"method": NAME_CHECK, "result": "pass"}] if name_checked else []),
        *(
            [{"method": CHALLENGE_CHECK, "result": challenge}] if challenge else []
        ),  # only when the challenge was on: pass, or inconclusive when the last attempt did not follow the instructions
        {
            "method": CHECK_NAME,
            "result": "pass"
            if result is Result.VERIFIED
            else ("review" if review else "inconclusive"),
            **({"score": f"{score:.3f}"} if score is not None else {}),
            **(
                {"threshold": f"{threshold:.3f}"}
                if score is not None and threshold is not None
                else {}
            ),
        },
    ]


def attempts_left(used: int, allowed: int) -> int:
    return max(0, allowed - used)


def check_live_eligible(
    *,
    country: str,
    workflow_id: str,
    grant_markets: Collection[str],
    grant_methods: Collection[str],
    any_market: bool = False,
) -> None:
    """A production session needs a workflow the live check can serve, a check the company's grant names, and a country the grant names. Refused before the customer is shown anything.

    `any_market`: the deployment opens production by itself (self-serve), so the company's own owner decides where to verify people and the countries typed into the request do not limit them. The platform still
    refuses a country it has no policy for, in `enabled_rules`; this only stops a list typed once from becoming a wall."""
    if workflow_id != LIVE_WORKFLOW:
        raise PartnerError(
            "PRODUCT_NOT_ENTITLED",
            "Only the document and selfie workflow is available for live verification. Use wf_document_selfie.",
        )
    if LIVE_METHOD not in grant_methods:
        raise PartnerError(
            "PRODUCT_NOT_ENTITLED",
            "Your production approval does not include the face match check.",
        )
    if not any_market and country.upper() not in {c.upper() for c in grant_markets}:
        raise PartnerError(
            "MARKET_NOT_ENABLED", f"Your production approval does not include {country.upper()}."
        )
