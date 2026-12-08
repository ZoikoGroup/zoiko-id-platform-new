"""Why verifications fail (Command Center): plain reasons, applicant versus integration, waiting is not failing, small groups withheld."""

from __future__ import annotations

from datetime import UTC, datetime

from zid_platform.modules.verify_analytics.domain import failures as fl

T = datetime(2026, 12, 7, 8, 0, tzinfo=UTC)


def err(code: str, status: int, n: int, sessions: int) -> dict[str, object]:
    return {"error_code": code, "status": status, "n": n, "sessions": sessions, "last_at": T}


def raw(**kw: object) -> dict[str, object]:
    return {"errors": [], "states": {}, "outcomes": {}, "reasons": [], "stuck": [], **kw}


def test_a_name_refusal_is_the_applicants_and_says_what_to_do() -> None:
    out = fl.build(raw(errors=[err("CAPTURE_REFUSED", 422, 11, 8)]), k=2)
    r = out["refusals"][0]
    assert (r["who"], r["count"], r["sessions"]) == (fl.APPLICANT, 11, 8)
    assert "name" in r["todo"].lower() and r["last_at"].startswith("2026-12-07")


def test_setup_mistakes_are_the_integrations() -> None:
    out = fl.build(
        raw(errors=[err("MARKET_NOT_ENABLED", 403, 4, 3), err("TENANT_SCOPE_DENIED", 403, 6, 3)]),
        k=2,
    )
    assert {r["who"] for r in out["refusals"]} == {fl.INTEGRATION}


def test_waiting_for_a_decision_is_not_counted_as_a_failure() -> None:
    out = fl.build(
        raw(errors=[err("DECISION_NOT_AVAILABLE", 404, 47, 12), err("CAPTURE_REFUSED", 422, 3, 3)]),
        k=2,
    )
    assert [r["code"] for r in out["refusals"]] == ["CAPTURE_REFUSED"]


def test_an_unknown_code_is_still_shown_with_its_status() -> None:
    out = fl.build(raw(errors=[err("SOMETHING_NEW", 409, 5, 5)]), k=2)
    assert "409" in out["refusals"][0]["what"] and out["refusals"][0]["who"] == fl.INTEGRATION


def test_a_small_group_is_withheld_and_so_is_its_neighbour() -> None:
    out = fl.build(
        raw(
            errors=[
                err("CAPTURE_REFUSED", 422, 40, 30),
                err("NOT_FOUND", 404, 1, 1),
                err("VALIDATION_FAILED", 422, 9, 9),
            ]
        ),
        k=5,
    )
    by = {r["code"]: r for r in out["refusals"]}
    assert by["NOT_FOUND"]["suppressed"] is True and by["NOT_FOUND"]["count"] is None
    assert (
        by["VALIDATION_FAILED"].get("suppressed") is True
    )  # the next smallest, so the difference cannot reveal the first
    assert by["CAPTURE_REFUSED"]["count"] == 40


def test_one_person_retrying_is_one_person_for_the_group_rule() -> None:
    out = fl.build(
        raw(errors=[err("CAPTURE_REFUSED", 422, 30, 1), err("NOT_FOUND", 404, 30, 30)]), k=5
    )
    assert {r["code"] for r in out["refusals"] if r.get("suppressed")} >= {"CAPTURE_REFUSED"}


def test_stages_say_where_people_stopped_and_decision_reasons_use_words() -> None:
    out = fl.build(
        raw(
            states={"ready": 9, "capture_started": 8, "completed": 2},
            outcomes={"verified": 2},
            reasons=[{"outcome": "verified", "reason": "FACE_MATCHES_DOCUMENT_PHOTO", "n": 2}],
        ),
        k=2,
    )
    assert [s["label"] for s in out["stages"]] == [
        "Link created, never opened",
        "Started the photographs, did not finish",
    ]
    assert out["decision_reasons"][0]["label"] == "Face matches the document photograph"
    assert out["sessions"] == {"total": 19, "decided": 2, "unfinished": 17}


def test_individual_unfinished_sessions_are_listed_only_when_the_total_clears_the_minimum() -> None:
    stuck = [
        {
            "session_id": "vfs_1",
            "status": "capture_started",
            "country": "GB",
            "created_at": T,
            "last_error": "CAPTURE_REFUSED",
            "refusals": 3,
        }
    ]
    shown = fl.build(raw(states={"capture_started": 3}, stuck=stuck), k=2)["unfinished_sessions"]
    assert shown[0]["refusals"] == 3 and "photograph" in shown[0]["why"]
    assert (
        fl.build(raw(states={"capture_started": 1}, stuck=stuck), k=2)["unfinished_sessions"] == []
    )


def test_an_error_before_any_session_exists_is_sized_by_its_requests() -> None:
    out = fl.build(raw(errors=[err("MARKET_NOT_ENABLED", 403, 4, 0)]), k=2)
    assert out["refusals"][0]["count"] == 4 and not out["refusals"][0].get("suppressed")


def test_each_day_is_counted_and_a_small_day_is_withheld_with_its_neighbour() -> None:
    from datetime import date

    days = [
        {
            "day": date(2026, 12, 4),
            "started": 30,
            "verified": 20,
            "not_verified": 4,
            "unfinished": 6,
        },
        {"day": date(2026, 12, 5), "started": 1, "verified": 0, "not_verified": 0, "unfinished": 1},
        {"day": date(2026, 12, 6), "started": 9, "verified": 5, "not_verified": 1, "unfinished": 3},
    ]
    out = fl.build(raw(daily=days), k=5)["daily"]
    assert out[0] == {
        "day": "2026-12-04",
        "started": 30,
        "verified": 20,
        "not_verified": 4,
        "unfinished": 6,
    }
    assert out[1]["suppressed"] is True and out[1]["started"] is None
    assert (
        out[2]["suppressed"] is True and out[2]["verified"] is None
    )  # the next smallest, so the total cannot give the first away


def test_attempts_are_counted_by_result_with_words_and_small_groups_are_withheld() -> None:
    out = fl.build(
        raw(
            attempts=[
                {
                    "result": "REFUSED",
                    "reason": "DETAILS_DO_NOT_MATCH_DOCUMENT",
                    "n": 9,
                    "sessions": 6,
                },
                {
                    "result": "RETAKE",
                    "reason": "FACE_DOES_NOT_MATCH_DOCUMENT_PHOTO",
                    "n": 4,
                    "sessions": 1,
                },
                {"result": "ACCEPTED", "reason": "", "n": 20, "sessions": 20},
            ]
        ),
        k=2,
    )["attempts"]
    refused = next(a for a in out if a["result"] == "REFUSED")
    assert (
        refused["result_label"] == "Refused before checking"
        and refused["label"] == "The typed name was not found on the document"
    )
    assert (
        next(a for a in out if a["result"] == "RETAKE").get("suppressed") is True
    )  # one person: withheld, and so is its neighbour
    assert (
        refused.get("suppressed") is True
        and next(a for a in out if a["result"] == "ACCEPTED")["count"] == 20
    )
    assert next(a for a in out if a["result"] == "ACCEPTED")["code"] is None


def test_risk_levels_and_their_reasons_are_counted_with_the_small_group_rule() -> None:
    out = fl.build(
        raw(
            risk={"LOW": 30, "MEDIUM": 9, "HIGH": 1},
            risk_reasons=[
                {"code": "MANY_RETAKES", "text": "3 or more tries were needed.", "n": 12},
                {"code": "X", "text": "x", "n": 1},
            ],
        ),
        k=2,
    )
    assert {r["level"]: r.get("count") for r in out["risk"] if not r.get("suppressed")}["LOW"] == 30
    assert next(r for r in out["risk"] if r["level"] == "HIGH").get("suppressed") is True
    assert out["risk_reasons"][0]["label"] == "3 or more tries were needed."
