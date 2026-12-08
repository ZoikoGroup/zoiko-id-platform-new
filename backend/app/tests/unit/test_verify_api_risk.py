"""The risk summary of a verification (CR-197): fixed rules, a level and reasons, never a number, never an accusation."""

from zid_platform.modules.verify_api.domain import risk as rk


def level(**kw: object) -> dict:
    return rk.assess(rk.Facts(**kw))


def test_a_clean_check_is_low_and_says_nothing_unusual() -> None:
    r = level(face_score=0.7, face_threshold=0.363)
    assert r["level"] == rk.LOW and r["reasons"] == []


def test_one_typo_refusal_is_not_a_reason_but_repeated_refusals_are() -> None:
    assert level(refusals=1, face_score=0.7, face_threshold=0.363)["reasons"] == []
    many = level(refusals=5, face_score=0.7, face_threshold=0.363)
    assert many["level"] == rk.MEDIUM and many["reasons"][0]["code"] == "MANY_REFUSED_PHOTOGRAPHS"


def test_reasons_add_up_to_high_and_come_heaviest_first() -> None:
    r = level(
        refusals=4,
        attempts_used=3,
        face_score=0.1,
        face_threshold=0.363,
        reasons=("LIVENESS_NOT_CONFIRMED",),
    )
    assert r["level"] == rk.HIGH
    codes = [x["code"] for x in r["reasons"]]
    assert (
        codes[0]
        in {"FACE_WELL_UNDER_THE_LINE", "HEAD_TURN_NOT_FOLLOWED", "MANY_REFUSED_PHOTOGRAPHS"}
        and "MANY_RETAKES" in codes
    )


def test_a_near_miss_is_medium_and_a_far_miss_is_not_called_a_near_miss() -> None:
    near = level(face_score=0.33, face_threshold=0.363, near_miss=True)
    assert near["level"] == rk.MEDIUM and near["reasons"][0]["code"] == "FACE_JUST_UNDER_THE_LINE"
    assert (
        level(face_score=0.1, face_threshold=0.363)["reasons"][0]["code"]
        == "FACE_WELL_UNDER_THE_LINE"
    )


def test_nothing_measured_is_not_called_low() -> None:
    assert level()["level"] == rk.UNKNOWN


def test_a_reused_reference_and_a_very_fast_finish_are_advice_only() -> None:
    r = level(
        face_score=0.7, face_threshold=0.363, other_sessions_same_reference=5, seconds_to_finish=8
    )
    assert {x["code"] for x in r["reasons"]} == {
        "REFERENCE_USED_MANY_TIMES",
        "FINISHED_UNUSUALLY_FAST",
    } and r["level"] == rk.MEDIUM


def test_the_result_names_what_was_not_checked_and_has_no_number_or_accusation() -> None:
    r = level(face_score=0.7, face_threshold=0.363, refusals=5)
    assert set(r["not_available"]) == {"DEVICE", "NETWORK", "DOCUMENT_AUTHENTICITY"}
    text = str(r).lower()
    assert "score" not in text and "fraud" not in text and "fake" not in text
