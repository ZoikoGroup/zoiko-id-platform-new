"""Instruction-based liveness: the random order, and the judging of simulated head turns (CR-185)."""

from __future__ import annotations

from zid_platform.modules.verification.domain import liveness_challenge as lc
from zid_platform.modules.verification.domain.liveness_challenge import FrameRead


def frame(
    t: int, nose_offset: float | None, *, similarity: float | None = 0.6, faces: int = 1
) -> FrameRead:
    """A frame whose face looks `nose_offset` eye distances to the person's left (negative: right). Eyes 60 px apart."""
    if nose_offset is None:
        return FrameRead(t, 0, None, None)
    nose_x = 130 + nose_offset * 60
    marks = ((100.0, 100.0), (160.0, 100.0), (nose_x, 125.0), (110.0, 150.0), (150.0, 150.0))
    return FrameRead(t, faces, marks, similarity)


def run(asked: tuple[str, ...], *, start: float = 0.02) -> list[FrameRead]:
    """Straight, then each turn held for three frames and a return to the middle held for two, with the person's own straight at `start`."""
    side = {"left": 0.3, "right": -0.3}
    out: list[FrameRead] = []
    t = 0
    for off in (start, start):
        out.append(frame(t, off))
        t += 300
    for d in asked:
        for off in (start + side[d] / 2, start + side[d], start + side[d]):
            out.append(frame(t, off))
            t += 300
        for off in (start + 0.01, start):
            out.append(frame(t, off))
            t += 300
    return out


def test_the_order_comes_from_the_nonce_alone_and_all_orders_occur() -> None:
    assert lc.challenge_for("abc") == lc.challenge_for("abc")
    seen = {lc.challenge_for(f"n{i}") for i in range(300)}
    assert len(seen) == 2**lc.TURNS and all(len(s) == lc.TURNS for s in seen)
    assert all(set(s) <= set(lc.DIRECTIONS) for s in seen)


def test_a_person_who_does_what_is_asked_passes_whatever_their_own_straight_is() -> None:
    for asked in (("left", "right", "left"), ("right", "right", "left"), ("left", "left", "left")):
        for start in (0.0, 0.05, -0.04):
            frames = run(asked, start=start)
            assert len(frames) <= lc.MAX_FRAMES
            assert lc.evaluate(asked, frames) == lc.Outcome(True, ()), (asked, start)


def test_the_wrong_order_a_missing_turn_or_a_turn_that_never_comes_back_fails() -> None:
    asked = ("left", "right", "left")
    assert lc.evaluate(asked, run(("right", "left", "left"))).reasons == (
        "LIVENESS_SEQUENCE_WRONG",
    )
    assert lc.evaluate(asked, run(("left", "right"))).passed is False
    stuck = run(asked)[:-2] + [frame(9000, 0.3), frame(9300, 0.3)]  # ends turned, not straight
    assert lc.evaluate(asked, stuck).reasons == ("LIVENESS_SEQUENCE_WRONG",)
    # a still photograph: nothing moves
    still = [frame(i * 300, 0.02) for i in range(12)]
    assert lc.evaluate(asked, still).reasons == ("LIVENESS_SEQUENCE_WRONG",)


def test_two_turns_the_same_way_need_the_middle_between_them() -> None:
    held = (
        [frame(0, 0.02), frame(300, 0.02)]
        + [frame(600 + i * 300, 0.3) for i in range(6)]
        + [frame(3000, 0.02), frame(3300, 0.02)]
    )
    assert lc.evaluate(("left", "left", "left"), held).passed is False  # one long turn is not three
    assert lc.evaluate(("left",), held).reasons == ()  # (one turn is what it is)


def test_a_single_noisy_frame_does_not_count_as_a_turn() -> None:
    asked = ("left", "right", "left")
    frames = run(asked)
    frames.insert(4, frame(1250, -0.3))  # one stray frame, in the middle of a left turn's approach
    frames.sort(key=lambda f: f.t_ms)
    assert lc.evaluate(asked, frames).passed is True


def test_a_frame_with_no_face_too_many_faces_too_few_frames_or_too_slow_each_fail_for_their_own_reason() -> (
    None
):
    asked = ("left", "right", "left")
    base = run(asked)
    assert lc.evaluate(asked, base[:5]).reasons == ("LIVENESS_TOO_FEW_FRAMES",)
    lost = [frame(f.t_ms, None) if i % 2 == 0 else f for i, f in enumerate(base)]
    assert lc.evaluate(asked, lost).reasons == ("LIVENESS_FACE_LOST",)
    crowded = list(base)
    crowded[6] = frame(base[6].t_ms, 0.3, faces=2)
    assert lc.evaluate(asked, crowded).reasons == ("LIVENESS_MULTIPLE_FACES",)
    slow = list(base)
    slow[-1] = frame(lc.MAX_SECONDS * 1000 + 5000, 0.02)
    assert lc.evaluate(asked, slow).reasons == ("LIVENESS_TOO_SLOW",)


def test_a_different_face_part_way_through_fails_even_if_the_turns_are_right() -> None:
    asked = ("left", "right", "left")
    swapped = [
        f if i < 8 else frame(f.t_ms, (f.landmarks[2][0] - 130) / 60, similarity=0.05)
        for i, f in enumerate(run(asked))
        if f.landmarks
    ]  # type: ignore[index]
    assert lc.evaluate(asked, swapped).reasons == ("LIVENESS_NOT_SAME_PERSON",)
    unmeasured = [FrameRead(f.t_ms, f.faces, f.landmarks, None) for f in run(asked)]
    assert lc.evaluate(asked, unmeasured).reasons == (
        "LIVENESS_NOT_SAME_PERSON",
    )  # no similarity, no pass
