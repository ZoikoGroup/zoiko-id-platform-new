"""The pure rules for the live check (CR-164): the truthful assurance, the fixed reasons, the outcome mapping and the eligibility check."""

from __future__ import annotations

from typing import Any

import pytest
from zid_platform.modules.verify_api.domain import live as lv
from zid_platform.modules.verify_api.domain import sessions as ss
from zid_platform.modules.verify_api.domain.model import PartnerError


def code(fn: Any, *a: Any, **k: Any) -> str:
    with pytest.raises(PartnerError) as e:
        fn(*a, **k)
    return e.value.code


def test_the_assurance_and_the_check_say_exactly_what_ran_and_nothing_more() -> None:
    assert lv.LIVE_ASSURANCE == {"scheme": "zoikoid-proofing", "level": "FACE_MATCH_NO_LIVENESS"}
    for result in lv.Result:
        assert [c["method"] for c in lv.checks_for(result, name_checked=False)] == [
            "face_match"
        ]  # never a document authenticity or a liveness line
        assert [c["method"] for c in lv.checks_for(result)] == [
            "document_name",
            "face_match",
        ]  # the typed name was found on the document: the only other check that ran
    assert lv.checks_for(lv.Result.VERIFIED)[-1]["result"] == "pass"
    assert (
        lv.checks_for(lv.Result.INCONCLUSIVE)[-1]["result"] == "inconclusive"
    )  # never "fail": a mismatch is not an accusation
    text = (lv.LIVE_POLICY_NOTE + " ".join(lv.PARTNER_REASONS)).lower()
    for claim in ("liveness_pass", "authentic", "fraud", "verified person"):
        assert claim not in text


def test_a_partner_sees_only_the_fixed_reasons_and_never_an_accusation() -> None:
    assert lv.partner_reasons(
        ["FACE_DOES_NOT_MATCH_DOCUMENT_PHOTO", "FACE_CONSENT_GIVEN", "ALTERNATE_ROUTE_REVIEW_ONLY"]
    ) == ["FACE_DOES_NOT_MATCH_DOCUMENT_PHOTO"]
    # what would read as an accusation is folded into a neutral reason, in a stable order
    assert lv.partner_reasons(
        ["DOCUMENT_MANIPULATION_INDICATED", "PRESENTATION_ATTACK_DETECTED"]
    ) == ["FACE_NOT_FOUND_OR_UNCLEAR", "DOCUMENT_UNREADABLE"]
    assert lv.partner_reasons(["MRZ_CHECK_DIGITS_FAILED", "DOCUMENT_READING_NOT_RELIABLE"]) == [
        "DOCUMENT_UNREADABLE"
    ]
    assert lv.partner_reasons(["DOCUMENT_EXPIRED_POLICY_REVIEW"]) == ["DOCUMENT_EXPIRED"]
    assert lv.partner_reasons([]) == []
    shown = {
        r
        for engine in (
            "DOCUMENT_MANIPULATION_INDICATED",
            "CAPTURE_INJECTION_RISK",
            "PRESENTATION_ATTACK_DETECTED",
            "CLONE_SUSPECTED",
        )
        for r in lv.partner_reasons([engine])
    }
    assert shown <= set(lv.PARTNER_REASONS)
    assert not any(
        "MANIPULAT" in r or "ATTACK" in r or "CLONE" in r or "INJECTION" in r for r in shown
    )


def test_only_an_approval_is_verified_and_a_failure_is_a_retake_then_inconclusive_never_not_verified() -> (
    None
):
    ok = lv.outcome_of("APPROVED", ["FACE_MATCHES_DOCUMENT_PHOTO_NO_LIVENESS"], attempts_left=3)
    assert ok.result is lv.Result.VERIFIED and ok.reasons == ("FACE_MATCHES_DOCUMENT_PHOTO",)
    for decision in ("INDETERMINATE", "REJECTED", "REVIEW_REQUIRED", "ABANDONED"):
        again = lv.outcome_of(decision, ["FACE_NOT_FOUND_OR_UNCLEAR"], attempts_left=2)
        assert again.result is lv.Result.RETRY and again.reasons == (
            "FACE_NOT_FOUND_OR_UNCLEAR",
        ), decision
        done = lv.outcome_of(decision, ["FACE_DOES_NOT_MATCH_DOCUMENT_PHOTO"], attempts_left=0)
        assert done.result is lv.Result.INCONCLUSIVE and done.reasons == (
            "FACE_DOES_NOT_MATCH_DOCUMENT_PHOTO",
            "ATTEMPTS_USED_UP",
        ), decision
    # a retake with nothing recognised still says something neutral
    assert lv.outcome_of("INDETERMINATE", ["SOMETHING_INTERNAL"], attempts_left=1).reasons == (
        "ENGINE_UNAVAILABLE",
    )
    # an exhausted case is final even if a count says tries remain
    assert (
        lv.outcome_of("INDETERMINATE", [], attempts_left=2, exhausted=True).result
        is lv.Result.INCONCLUSIVE
    )
    assert lv.attempts_left(1, 3) == 2 and lv.attempts_left(5, 3) == 0


def test_a_production_session_needs_the_live_workflow_a_named_check_and_a_named_country() -> None:
    ok: dict[str, Any] = {
        "country": "gb",
        "workflow_id": "wf_document_selfie",
        "grant_markets": ["GB", "US"],
        "grant_methods": ["face_match", "document_authenticity"],
    }
    lv.check_live_eligible(**ok)
    assert (
        code(lv.check_live_eligible, **{**ok, "workflow_id": "wf_document_only"})
        == "PRODUCT_NOT_ENTITLED"
    )
    assert (
        code(lv.check_live_eligible, **{**ok, "grant_methods": ["document_authenticity"]})
        == "PRODUCT_NOT_ENTITLED"
    )
    assert code(lv.check_live_eligible, **{**ok, "country": "FR"}) == "MARKET_NOT_ENABLED"
    assert code(lv.check_live_eligible, **{**ok, "grant_markets": []}) == "MARKET_NOT_ENABLED"


def test_when_production_opens_by_itself_the_owner_is_not_limited_to_the_countries_typed_in_the_request() -> (
    None
):
    ok: dict[str, Any] = {
        "country": "in",
        "workflow_id": "wf_document_selfie",
        "grant_markets": ["GB"],
        "grant_methods": ["face_match"],
    }
    assert code(lv.check_live_eligible, **ok) == "MARKET_NOT_ENABLED"
    lv.check_live_eligible(**ok, any_market=True)
    # the workflow and the check are still required: only the country list stops being a wall
    assert (
        code(lv.check_live_eligible, **{**ok, "workflow_id": "wf_document_only"}, any_market=True)
        == "PRODUCT_NOT_ENTITLED"
    )
    assert (
        code(lv.check_live_eligible, **{**ok, "grant_methods": []}, any_market=True)
        == "PRODUCT_NOT_ENTITLED"
    )


def test_a_refused_photograph_leaves_the_person_where_they_can_try_again() -> None:
    # a refusal spends no try and rolls back, so the session still waits for photographs; answering the notice again there is accepted (CAPTURE_STARTED, or ACTION_REQUIRED after a retake)
    assert ss.RETRYABLE == frozenset({ss.Status.CAPTURE_STARTED, ss.Status.ACTION_REQUIRED})
    assert not ss.RETRYABLE & ss.FINAL
    assert (
        ss.Status.READY not in ss.RETRYABLE
    )  # a session never opened still needs the normal first answer


def test_the_refusal_limit_is_bounded(monkeypatch) -> None:
    from zid_platform.modules.verify_api.application import hosted_live as hl

    monkeypatch.delenv("ZID_VERIFY_MAX_REFUSALS", raising=False)
    assert hl.max_refusals() == 5
    for raw, want in (("1", 2), ("500", 50), ("x", 5), ("7", 7)):
        monkeypatch.setenv("ZID_VERIFY_MAX_REFUSALS", raw)
        assert hl.max_refusals() == want


def test_only_a_measured_face_that_just_missed_goes_to_a_person() -> None:
    miss = ["FACE_DOES_NOT_MATCH_DOCUMENT_PHOTO"]
    assert lv.near_miss(miss, 0.33, 0.363, 0.05) is True
    assert lv.near_miss(miss, 0.30, 0.363, 0.05) is False  # too far under
    assert lv.near_miss(miss, 0.33, 0.363, 0.0) is False  # off by default
    assert lv.near_miss(miss, 0.40, 0.363, 0.05) is False  # not under the line
    assert (
        lv.near_miss(["FACE_NOT_FOUND_OR_UNCLEAR"], 0.33, 0.363, 0.05) is False
    )  # an unclear picture is a retake
    assert lv.near_miss(miss, None, 0.363, 0.05) is False
    assert lv.checks_for(lv.Result.INCONCLUSIVE, review=True)[-1]["result"] == "review"
