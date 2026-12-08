"""The face similarity is kept on the stored decision for the company's own signed-in administrators and never reaches what the company's server or webhook receives."""

from __future__ import annotations

from datetime import UTC, datetime

from zid_platform.modules.verify_api.application import sessions_service as svc
from zid_platform.modules.verify_api.domain import live as lv


def test_the_score_and_what_it_needed_are_stored_with_the_face_check_only() -> None:
    checks = lv.checks_for(lv.Result.VERIFIED, score=0.6234, threshold=0.363)
    face = next(c for c in checks if c["method"] == lv.CHECK_NAME)
    assert face["score"] == "0.623" and face["threshold"] == "0.363"
    assert all("score" not in c for c in checks if c["method"] != lv.CHECK_NAME)


def test_no_score_is_stored_when_none_was_measured() -> None:
    assert all(set(c) == {"method", "result"} for c in lv.checks_for(lv.Result.INCONCLUSIVE))


def _decision() -> dict:
    return {
        "session_id": "vfs_" + "a" * 32,
        "decision_id": "dec_" + "b" * 32,
        "outcome": "verified",
        "sandbox": False,
        "checks": lv.checks_for(lv.Result.VERIFIED, score=0.62, threshold=0.363),
        "reason_codes": [],
        "policy_version": "p1",
        "region": "eu",
        "completed_at": datetime(2026, 12, 3, tzinfo=UTC),
        "decision_version": 1,
        "supersedes_decision_id": None,
    }


def test_what_the_companys_server_receives_has_no_score_but_the_console_detail_has() -> None:
    row = {"status": "completed"}
    server = svc.decision_view(_decision(), row)
    assert all("score" not in c and "threshold" not in c for c in server["checks"])
    assert "0.62" not in str(server)
    console = svc.decision_view(_decision(), row, with_score=True)
    assert any(c.get("score") == "0.620" for c in console["checks"])
    assert server["assurance"] is not None and server["outcome"] == "verified"
