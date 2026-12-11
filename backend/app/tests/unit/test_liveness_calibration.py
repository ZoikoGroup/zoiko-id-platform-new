"""Choosing the head-turn liveness numbers from measured recordings (pure arithmetic).

Every recording here is a made-up fixture used to exercise the counting. They are tagged LIVE only so the counting rules treat them as evidence inside the test; none of this is evidence of how the
platform performs on real people, and the module refuses to count anything tagged SYNTHETIC.
"""

import pytest
from zid_platform.modules.verification.domain import liveness_calibration as cal
from zid_platform.modules.verification.domain import liveness_challenge as lc

ASKED = ("left", "right", "left")


def landmarks(nose_offset: float) -> tuple[tuple[float, float], ...]:
    # right eye, left eye, nose tip, right mouth corner, left mouth corner; eye distance 1.0, so the offset is the nose x
    return ((-0.5, 0.0), (0.5, 0.0), (nose_offset, 0.5), (-0.3, 1.0), (0.3, 1.0))


def frames(offsets: list[float], similarity: float = 0.8) -> tuple[lc.FrameRead, ...]:
    return tuple(lc.FrameRead(i * 200, 1, landmarks(o), similarity) for i, o in enumerate(offsets))


def turns(size: float) -> list[float]:
    return [0, 0, 0, size, size, size, 0, 0, -size, -size, -size, 0, 0, size, size, size, 0, 0, 0]


def rec(
    i: int,
    *,
    genuine: bool,
    size: float,
    kind: str | None = None,
    source: str = "LIVE",
    person: str | None = None,
    device: str | None = None,
) -> cal.Recording:
    offs = turns(size) if size else [0.0] * 19
    return cal.Recording(
        f"r{i}",
        genuine,
        kind,
        ASKED,
        frames(offs),
        source,
        person or f"p{i % 7}",
        device or f"d{i % 3}",
    )


def test_upper_bound_is_the_rule_of_three_with_none_seen_and_wilson_otherwise() -> None:
    assert cal.upper_bound(0, 100) == pytest.approx(0.03)
    assert cal.upper_bound(0, 0) == 1.0
    assert cal.upper_bound(5, 100) > 0.05  # above what was seen
    assert cal.upper_bound(5, 100) < 0.12
    assert cal.upper_bound(100, 100) == pytest.approx(1.0)


def test_a_clear_turn_passes_and_a_still_face_is_an_attack_the_judge_refuses() -> None:
    th = lc.Thresholds()
    m = cal.measure(
        [rec(1, genuine=True, size=0.4), rec(2, genuine=False, size=0, kind="PRINT_PHOTO")], th
    )
    assert (m.genuine_total, m.genuine_passed, m.attack_total, m.attack_accepted) == (1, 1, 1, 0)
    assert m.frr == 0.0 and m.far == 0.0


def test_genuine_failures_are_counted_by_reason() -> None:
    m = cal.measure([rec(1, genuine=True, size=0.05)], lc.Thresholds())  # turns too small to count
    assert m.genuine_passed == 0 and m.frr == 1.0
    assert m.genuine_failure_reasons == {"LIVENESS_SEQUENCE_WRONG": 1}


def test_a_replay_of_the_right_movement_is_accepted_and_the_report_says_so() -> None:
    m = cal.measure([rec(1, genuine=False, size=0.4, kind="VIDEO_REPLAY")], lc.Thresholds())
    assert m.attack_accepted == 1 and m.attack_by_kind == {
        "VIDEO_REPLAY": (1, 1)
    }  # the challenge does not stop a live replay


def test_synthetic_recordings_are_never_measured() -> None:
    rows = cal.sweep(
        [
            rec(1, genuine=True, size=0.4, source="SYNTHETIC"),
            rec(2, genuine=False, size=0, kind="PRINT_PHOTO", source="SYNTHETIC"),
        ],
        [lc.Thresholds()],
    )
    assert rows[0].measurement.genuine_total == 0 and rows[0].measurement.attack_total == 0


def test_check_refuses_what_cannot_be_measured() -> None:
    with pytest.raises(cal.CalibrationError, match="UNKNOWN_SOURCE"):
        cal.check([rec(1, genuine=True, size=0.4, source="WEBCAM")])
    with pytest.raises(cal.CalibrationError, match="GENUINE_WITH_ATTACK_KIND"):
        cal.check([rec(1, genuine=True, size=0.4, kind="PRINT_PHOTO")])
    with pytest.raises(cal.CalibrationError, match="ATTACK_WITHOUT_KIND"):
        cal.check([rec(1, genuine=False, size=0)])
    bad = cal.Recording("x", True, None, ("sideways",), frames(turns(0.4)), "LIVE")
    with pytest.raises(cal.CalibrationError, match="ASKED_SEQUENCE_INVALID"):
        cal.check([bad])


def _set(
    n_genuine: int, n_attack: int, *, attack_size: float = 0.0, kind: str = "PRINT_PHOTO"
) -> list[cal.Recording]:
    return [rec(i, genuine=True, size=0.4) for i in range(n_genuine)] + [
        rec(100 + i, genuine=False, size=attack_size, kind=kind) for i in range(n_attack)
    ]


def test_it_refuses_to_recommend_from_too_few_recordings() -> None:
    few = _set(5, 60)
    rec1 = cal.recommend(cal.sweep(few), few, max_far=0.05)
    assert not rec1.ok and rec1.reason == "TOO_FEW_GENUINE_RECORDINGS"
    few_attacks = _set(60, 5)
    rec2 = cal.recommend(cal.sweep(few_attacks), few_attacks, max_far=0.05)
    assert not rec2.ok and rec2.reason == "TOO_FEW_ATTACK_RECORDINGS"


def test_it_recommends_numbers_when_attacks_are_all_refused_and_says_how_many_stand_behind_it() -> (
    None
):
    data = _set(40, 70)
    out = cal.recommend(
        cal.sweep(data), data, max_far=0.05
    )  # 0 accepted of 70: the bound is 3/70 = 4.3%
    assert out.ok and out.thresholds is not None and out.measurement is not None
    assert out.measurement.frr == 0.0 and out.measurement.attack_accepted == 0
    assert out.people == 7 and out.devices == 3
    assert out.thresholds.centre_within < out.thresholds.turn_at


def test_no_numbers_meet_the_target_when_a_replay_gets_through_at_every_setting() -> None:
    data = _set(
        40, 40, attack_size=0.4, kind="VIDEO_REPLAY"
    )  # the attack does the very movement asked
    out = cal.recommend(cal.sweep(data), data, max_far=0.05)
    assert not out.ok and out.reason == "NO_NUMBERS_MEET_THE_TARGET"


def test_every_attack_kind_must_meet_the_target_not_the_average() -> None:
    data = _set(40, 70) + [
        rec(300 + i, genuine=False, size=0, kind="MASK") for i in range(5)
    ]  # 5 mask tries: even with none accepted the bound is 3/5
    out = cal.recommend(cal.sweep(data), data, max_far=0.05)
    assert not out.ok and out.reason == "NO_NUMBERS_MEET_THE_TARGET"


def test_the_target_must_be_a_real_rate() -> None:
    data = _set(40, 40)
    for bad in (0.0, 1.0, -1, 2):
        with pytest.raises(cal.CalibrationError, match="MAX_FAR_INVALID"):
            cal.recommend(cal.sweep(data), data, max_far=bad)


def test_the_default_grid_never_tries_a_centre_wider_than_the_turn_and_adds_vertical_only_when_asked() -> (
    None
):
    side = cal.default_grid(vertical=False)
    assert side and all(t.centre_within < t.turn_at for t in side)
    assert len({(t.turn_at_v, t.centre_within_v) for t in side}) == 1
    up = cal.default_grid(vertical=True)
    assert len({(t.turn_at_v, t.centre_within_v) for t in up}) > 1


def test_the_judge_with_no_thresholds_still_behaves_as_before() -> None:
    recording = rec(1, genuine=True, size=0.4)
    assert lc.evaluate(ASKED, recording.frames).passed
    assert lc.evaluate(ASKED, recording.frames, lc.Thresholds()).passed
    assert not lc.evaluate(ASKED, recording.frames, lc.Thresholds(turn_at=0.6)).passed
