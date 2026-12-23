"""The live check for a partner's customer (CR-164), against the real database and the real HTTP routes, with the photo and face services faked the way the identity tests fake them.

What these hold: a production session is refused BEFORE anything is created unless the grant names the country and the check AND the owners have published the face route and acknowledged its limits; the customer
must read the notice and agree before anything is photographed; only a match is `verified` and it carries the lowest grade by name; a face that does not match is a retake and then `inconclusive`, never `not_verified`;
a service problem spends no try; nothing is kept; and the identity claim an approved case leaves is ended at once.
"""

from __future__ import annotations

import asyncio
import base64
import json
import uuid
from datetime import UTC, datetime
from typing import Any

import pytest
from conftest import engine
from sqlalchemy import text
from test_idv_face_route_pg import similarity
from test_idv_media_pg import entry, photo
from test_idv_media_pg import fake_imaging as _fake_imaging  # noqa: F401  (autouse fixture)
from test_verify_api_go_live_pg import ALL, GOOD, SIGN, Company, code, operator_tx, uid
from zid_platform.modules.verification.application import document_integrity as integrity_app
from zid_platform.modules.verification.application import partner_capture
from zid_platform.modules.verification.application import suspensions as suspension_service
from zid_platform.modules.verification.application.capture_checks import FACE_ROUTE_ACK
from zid_platform.modules.verification.application.idv_document import DocumentReading
from zid_platform.modules.verification.domain import document_integrity as di
from zid_platform.modules.verification.domain import idv_policy
from zid_platform.modules.verification.domain import suspension as sp
from zid_platform.modules.verification.infrastructure import face_lab, idv_policy_file
from zid_platform.modules.verification.infrastructure.image_inspect import ImagingUnavailable
from zid_platform.modules.verify_api.api import sessions as sessions_api
from zid_platform.modules.verify_api.application import approvals_service
from zid_platform.modules.verify_api.application import go_live_service as go_live
from zid_platform.modules.verify_api.application.throttle import FailureLimiter

REASON_MATCH = ["FACE_MATCHES_DOCUMENT_PHOTO"]


def face_policy(threshold: float = 0.363) -> dict[str, Any]:
    return entry(
        result_valid_days=30,
        alternates=[
            {
                "route_id": "WEB_FACE",
                "may_approve": True,
                "automatic": True,
                "face_match": True,
                "face_threshold": threshold,
            }
        ],
    )


def publish(co: Company, *, acknowledged: bool = True, threshold: float = 0.363) -> None:
    """What the owners do: publish a country's policy and acknowledge the face route's limits."""
    table = idv_policy.parse({"markets": {"GB": face_policy(threshold)}})
    state = co.http.app.state  # type: ignore[attr-defined]
    state.idv_policies = lambda: table
    state.idv_face_route_ack = FACE_ROUTE_ACK if acknowledged else None


def go_production(co: Company) -> dict[str, str]:
    """Take a company through the real gate: sandbox certification, an operator review and a different operator's approval, a production application, a second administrator's approval of its credential, and a token."""
    co.ready()
    rid = co.http.post("/v1/verify-api/go-live-requests", headers=co.h, json=GOOD).json()[
        "request_id"
    ]
    op1, op2 = uid(), uid()

    async def operate() -> None:
        async with operator_tx(co.rt_url) as c:
            await go_live.start_review(c, rid, op1)
        async with operator_tx(co.rt_url) as c:
            await go_live.approve(c, rid, op2, ALL, None, sign=SIGN)

    asyncio.run(operate())
    app = co.http.post(
        "/v1/verify-api/applications",
        headers=co.h,
        json={"name": "Live app", "environment": "PRODUCTION"},
    )
    assert app.status_code == 201, app.text
    app_id = app.json()["application_id"]
    ask = co.http.post(
        f"/v1/verify-api/applications/{app_id}/credential-approvals",
        headers=co.h,
        json={"action": "ISSUE"},
    ).json()["approval_id"]

    async def second_admin() -> None:
        async with co.tx() as c:
            await approvals_service.approve(c, ask, uid(), None)

    asyncio.run(second_admin())
    cred = co.http.post(
        f"/v1/verify-api/applications/{app_id}/credentials", headers=co.h, json={"approval_id": ask}
    ).json()
    tok = co.http.post(
        "/v1/verify-api/oauth2/token",
        json={"client_id": cred["client_id"], "client_secret": cred["client_secret"]},
    ).json()["access_token"]
    return {"Authorization": f"Bearer {tok}"}


def create(co: Company, bearer: dict[str, str], **over: Any) -> Any:
    body = {
        "customer_reference": "cust-1",
        "country": "GB",
        "purpose_code": "customer_onboarding",
        "workflow_id": "wf_document_selfie",
        **over,
    }
    return co.http.post(
        "/v1/verify-api/verification-sessions",
        headers={**bearer, "Idempotency-Key": uid()},
        json=body,
    )


class Customer:
    """The person on the hosted page: only the link."""

    def __init__(self, co: Company, view: dict[str, Any]) -> None:
        self.co, self.session_id = co, view["session_id"]
        self.typed_name: str | None = "Anna Mueller"
        self.base = "/v1/verify-api/hosted/" + view["launch_url"].rsplit("/", 1)[-1]

    def get(self, suffix: str = "") -> Any:
        return self.co.http.get(self.base + suffix)

    def post(self, suffix: str, body: dict[str, Any] | None = None) -> Any:
        return self.co.http.post(self.base + suffix, json=body or {})

    def notice(self, agree: bool = True) -> Any:
        version = self.post(":open").json()["notice_version"]
        return self.post("/consent", {"consented": agree, "notice_version": version})

    def capture(self, nonce: str) -> Any:
        return self.post(
            "/capture",
            {
                "nonce": nonce,
                "captured_at": datetime.now(UTC).isoformat(),
                "image_base64": base64.b64encode(photo()).decode(),
                "selfie_base64": base64.b64encode(photo()).decode(),
                **({"name": self.typed_name} if self.typed_name is not None else {}),
            },
        )

    def attempt(self) -> Any:
        nonce = self.post("/nonce").json()["nonce"]
        return self.capture(nonce)


PAGE = {
    "text": "UNITED KINGDOM DRIVING LICENCE 1. MUELLER 2. ANNA 3. 01.02.1990 4a. 01.01.2020 4b. 01.01.2030 5. MUELLER9990101AB1CD 8. 1 HIGH STREET LONDON"
}


@pytest.fixture(autouse=True)
def page_text(monkeypatch: pytest.MonkeyPatch) -> None:
    """What the photo service reads off the document as free text, which a test can change through PAGE."""
    PAGE["text"] = (
        "UNITED KINGDOM DRIVING LICENCE 1. MUELLER 2. ANNA 3. 01.02.1990 4a. 01.01.2020 4b. 01.01.2030 5. MUELLER9990101AB1CD 8. 1 HIGH STREET LONDON"
    )

    async def read(image: bytes, **_: Any) -> str:
        return PAGE["text"]

    monkeypatch.setattr(partner_capture, "read_page_text", read)


def rows(owner_url: str, sql: str, **p: Any) -> list[Any]:
    async def run() -> list[Any]:
        async with engine(owner_url) as eng, eng.connect() as c:
            return list((await c.execute(text(sql), p)).all())

    return asyncio.run(run())


@pytest.fixture(autouse=True)
def fresh_limiter() -> None:
    sessions_api._hosted_limiter = (
        FailureLimiter()
    )  # failed links in other tests must not count here


def test_a_production_session_is_refused_before_anything_is_created_unless_every_gate_holds(
    rt_url: str, owner_url: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    similarity(monkeypatch, 0.9)
    co = Company(rt_url)
    try:
        bearer = go_production(co)
        # the owners have published nothing and acknowledged nothing
        nothing = create(co, bearer)
        assert nothing.status_code == 403 and code(nothing) == "MARKET_NOT_ENABLED"
        # a published policy is not enough without the acknowledgement that the route has no liveness test
        publish(co, acknowledged=False)
        assert code(create(co, bearer)) == "MARKET_NOT_ENABLED"
        publish(co)
        # a country the company's approval does not name
        assert code(create(co, bearer, country="FR")) == "MARKET_NOT_ENABLED"
        # a country the approval names but no policy serves (and the global policy is not accepted)
        assert code(create(co, bearer, country="US")) == "MARKET_NOT_ENABLED"
        # the workflow with no route that can produce a verified result
        assert code(create(co, bearer, workflow_id="wf_document_only")) == "PRODUCT_NOT_ENTITLED"
        # every gate holds
        ok = create(co, bearer)
        assert ok.status_code == 201, ok.text
        assert ok.json()["mode"] == "production" and ok.json()["launch_url"].startswith("https://")
        # only the one that was allowed exists
        listed = co.http.get("/v1/verify-api/verification-sessions", headers=bearer).json()
        assert len(listed["items"]) == 1
    finally:
        co.close()


def test_a_customer_reads_the_notice_agrees_is_photographed_and_a_match_is_verified_with_the_lowest_grade_named(
    rt_url: str, owner_url: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    similarity(monkeypatch, 0.6)
    co = Company(rt_url)
    try:
        bearer = go_production(co)
        publish(co)
        view = create(co, bearer).json()
        who = Customer(co, view)

        # what the page is told: a live check, the notice version to show, and the tries. Never the partner's reference, never a score.
        ctx = who.get().json()
        assert (
            ctx["live"] is True
            and ctx["available"] is True
            and ctx["sandbox"] is False
            and ctx["outcomes"] == []
        )
        assert ctx["notice_version"] == "verify-api-live:gb-web-1" and ctx["attempts_left"] == 3
        assert "cust-1" not in str(ctx) and view["session_id"] not in str(ctx)

        # the order cannot be skipped: no photograph before the notice, and no value before agreement
        assert code(who.post("/nonce")) == "SESSION_STATE_INVALID"
        assert code(who.capture("some-nonce-value")) == "SESSION_STATE_INVALID"
        # a notice other than the current one is refused, so what was shown is what was agreed to
        wrong = who.post("/consent", {"consented": True, "notice_version": "an-old-notice"})
        assert wrong.status_code == 422 and code(wrong) == "VALIDATION_FAILED"
        agreed = who.notice()
        assert agreed.status_code == 200 and agreed.json() == {"consented": True, "done": False}

        done = who.attempt()
        assert done.status_code == 200, done.text
        # the person is told only that the checking is done: no result, no score, no reason
        assert done.json() == {"done": True, "closed": False, "return_origin": None}

        decision = co.http.get(
            f"/v1/verify-api/verification-sessions/{view['session_id']}/decision", headers=bearer
        ).json()
        assert (
            decision["outcome"] == "verified"
            and decision["status"] == "completed"
            and decision["sandbox"] is False
        )
        assert decision["assurance"] == {
            "scheme": "zoikoid-proofing",
            "level": "FACE_MATCH_NO_LIVENESS",
        }
        assert decision["checks"] == [
            {"method": "document_name", "result": "pass"},
            {"method": "face_match", "result": "pass"},
        ]  # the checks that ran: the typed name was on the document, and the faces matched
        assert decision["reason_codes"] == REASON_MATCH
        assert decision["evidence_receipt_id"] is None and decision["decision_version"] == 1
        # the assurance level says "no liveness" by name; nothing ELSE in the decision may claim or hint at a check that did not run, or at a score (the clock time is left out: "40.657" contains "0.6")
        flat = str(
            {k: v for k, v in decision.items() if k not in ("assurance", "completed_at")}
        ).lower()
        for never in ("liveness", "authenticity", "0.6", "threshold", "similarity", "cosine"):
            assert never not in flat

        # the link is spent, and nothing is kept
        assert who.get().status_code == 404
        tenant = uuid.UUID(co.o.tenant)
        assert (
            rows(
                owner_url,
                "SELECT count(*) FROM verify.idv_case_media WHERE tenant_id = :t",
                t=tenant,
            )[0][0]
            == 0
        )
        # the identity claim an approved case records is about a pseudonym, not the company's own person, so it is ended at once
        assert [
            r[0]
            for r in rows(
                owner_url, "SELECT status FROM verify.idv_case_claim WHERE tenant_id = :t", t=tenant
            )
        ] == ["REVOKED"]
        # one usage fact at the start and one at the final decision, and the ledger agrees
        usage = co.http.get("/v1/verify-api/usage", headers=co.h).json()
        assert (
            usage["totals"]["production"]["verified"] == 1
            and usage["totals"]["production"]["sessions_started"] == 1
        )
        assert usage["reconciliation"]["reconciled"] is True
    finally:
        co.close()


def test_a_face_just_under_the_line_goes_to_a_person_and_one_far_under_is_still_a_retake(
    rt_url: str, owner_url: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("ZID_VERIFY_REVIEW_BAND", "0.05")
    co = Company(rt_url)
    try:
        bearer = go_production(co)
        publish(co)

        similarity(monkeypatch, 0.33)  # 0.033 under the 0.363 line
        view = create(co, bearer).json()
        who = Customer(co, view)
        assert who.notice().status_code == 200
        answer = who.attempt().json()
        assert answer["done"] is True and answer["review"] is True and answer["closed"] is False
        got = co.http.get(
            f"/v1/verify-api/verification-sessions/{view['session_id']}", headers=bearer
        ).json()
        assert got["status"] == "manual_review"
        decision = co.http.get(
            f"/v1/verify-api/verification-sessions/{view['session_id']}/decision", headers=bearer
        ).json()
        assert decision["outcome"] == "review_required"
        assert decision["reason_codes"] == ["NEAR_MATCH_SENT_FOR_REVIEW"]
        assert "0.33" not in str(
            decision
        )  # the score is never in what the company's server receives
        assert (
            "risk" not in decision
        )  # the risk summary is for the company's own administrators, in the console
        seen = co.http.get(f"/v1/verify-api/sessions/{view['session_id']}", headers=co.h).json()
        risk = seen["decisions"][-1]["risk"]
        assert (
            risk["level"] == "MEDIUM"
            and risk["reasons"][0]["code"] == "FACE_JUST_UNDER_THE_LINE"
            and risk["rules_version"] == "r1"
        )
        listing = co.http.get("/v1/verify-api/sessions", headers=co.h).json()
        assert (
            next(i for i in listing["items"] if i["session_id"] == view["session_id"])["risk_level"]
            == "MEDIUM"
        )

        # a company that turns it on receives the level and reasons with the decision it fetches, still no score
        changed = co.http.put(
            f"/v1/verify-api/applications/{seen['application_id']}/settings",
            headers=co.h,
            json={"share_risk_summary": True},
        )
        assert changed.status_code == 200 and changed.json()["share_risk_summary"] is True, (
            changed.text
        )
        shared = co.http.get(
            f"/v1/verify-api/verification-sessions/{view['session_id']}/decision", headers=bearer
        ).json()
        assert (
            shared["risk"]["level"] == "MEDIUM"
            and shared["risk"]["reasons"][0]["code"] == "FACE_JUST_UNDER_THE_LINE"
        )
        assert "0.33" not in str(shared)

        similarity(monkeypatch, 0.1)  # far under: still a plain retake
        far = Customer(co, create(co, bearer).json())
        assert far.notice().status_code == 200
        assert far.attempt().json()["retry"] is True
    finally:
        co.close()


def test_a_face_that_does_not_match_is_a_retake_and_then_inconclusive_never_not_verified(
    rt_url: str, owner_url: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    similarity(monkeypatch, 0.1)  # well below the line
    co = Company(rt_url)
    try:
        bearer = go_production(co)
        publish(co)
        view = create(co, bearer).json()
        who = Customer(co, view)
        assert who.notice().status_code == 200

        first = who.attempt().json()
        assert first == {
            "done": False,
            "retry": True,
            "reason": "FACE_DOES_NOT_MATCH_DOCUMENT_PHOTO",
            "attempts_left": 2,
        }
        assert (
            co.http.get(
                f"/v1/verify-api/verification-sessions/{view['session_id']}", headers=bearer
            ).json()["status"]
            == "action_required"
        )
        # the old one-time value is dead: the page must ask for a new one
        stale = who.post("/nonce").json()["nonce"]
        assert who.capture(stale).json()["attempts_left"] == 1
        assert (
            code(who.capture(stale)) == "SESSION_STATE_INVALID"
        )  # the same value twice, with no new one between

        last = who.attempt().json()
        assert last == {"done": True, "closed": True, "return_origin": None}

        decision = co.http.get(
            f"/v1/verify-api/verification-sessions/{view['session_id']}/decision", headers=bearer
        ).json()
        assert decision["outcome"] == "inconclusive" and decision["status"] == "inconclusive"
        assert decision["reason_codes"] == [
            "FACE_DOES_NOT_MATCH_DOCUMENT_PHOTO",
            "ATTEMPTS_USED_UP",
        ]
        assert decision["checks"] == [
            {"method": "document_name", "result": "pass"},
            {"method": "face_match", "result": "inconclusive"},
        ]
        assert (
            decision["assurance"] is None
        )  # no grade is claimed for a check that did not confirm anything
        assert "not_verified" not in str(decision) and "fraud" not in str(decision).lower()
        assert who.get().status_code == 404  # the link ends with the session
        # the company was told how far the person got, in order and with no gaps, and none of it is a decision
        progress = rows(
            owner_url,
            "SELECT aggregate_version, payload FROM events.outbox_event WHERE aggregate_type = 'verify_api_session_progress' "
            "AND aggregate_id = :s ORDER BY aggregate_version",
            s=view["session_id"],
        )
        seen = [json.loads(p)["status"] if isinstance(p, str) else p["status"] for _, p in progress]
        assert [v for v, _ in progress] == list(range(1, len(progress) + 1))
        assert seen[0] == "created" and seen[1] == "opened"
        assert "action_required" in seen and "submitted" in seen
        assert set(seen) <= {"created", "opened", "capture_started", "submitted", "action_required"}
        assert "outcome" not in str(progress) and "reason" not in str(progress)
        # a final, unconfirmed check is still a completed check for usage: one fact
        usage = co.http.get("/v1/verify-api/usage", headers=co.h).json()
        assert (
            usage["totals"]["production"]["sessions_started"] == 1
            and usage["totals"]["production"]["inconclusive"] == 1
        )
    finally:
        co.close()


def test_a_customer_who_declines_ends_the_session_with_nothing_photographed(
    rt_url: str, owner_url: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    similarity(monkeypatch, 0.9)
    co = Company(rt_url)
    try:
        bearer = go_production(co)
        publish(co)
        view = create(co, bearer).json()
        who = Customer(co, view)
        no = who.notice(agree=False)
        assert no.status_code == 200 and no.json() == {
            "consented": False,
            "done": True,
            "return_origin": None,
        }
        session = co.http.get(
            f"/v1/verify-api/verification-sessions/{view['session_id']}", headers=bearer
        ).json()
        assert session["status"] == "canceled"
        assert (
            co.http.get(
                f"/v1/verify-api/verification-sessions/{view['session_id']}/decision",
                headers=bearer,
            ).status_code
            == 404
        )  # no decision: nothing was checked
        assert (
            who.get().status_code == 404 and who.post("/nonce").status_code == 404
        )  # the link is spent
        assert (
            rows(
                owner_url,
                "SELECT count(*) FROM verify.idv_case_media WHERE tenant_id = :t",
                t=uuid.UUID(co.o.tenant),
            )[0][0]
            == 0
        )
    finally:
        co.close()


def test_a_service_problem_spends_no_try_and_the_same_step_can_be_repeated(
    rt_url: str, owner_url: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    co = Company(rt_url)
    try:
        bearer = go_production(co)
        publish(co)
        view = create(co, bearer).json()
        who = Customer(co, view)
        assert who.notice().status_code == 200
        nonce = who.post("/nonce").json()["nonce"]

        similarity(monkeypatch, 0.5, down=True)  # the face service is down
        down = who.capture(nonce)
        assert down.status_code == 503 and code(down) == "CAPTURE_UNAVAILABLE"
        # nothing changed: still waiting for photographs, still every try, and the same one-time value still works
        assert (
            co.http.get(
                f"/v1/verify-api/verification-sessions/{view['session_id']}", headers=bearer
            ).json()["status"]
            == "capture_started"
        )
        assert who.get().json()["attempts_left"] == 3

        similarity(monkeypatch, 0.9)  # it comes back
        ok = who.capture(nonce)
        assert ok.status_code == 200 and ok.json()["done"] is True
        assert (
            co.http.get(
                f"/v1/verify-api/verification-sessions/{view['session_id']}/decision",
                headers=bearer,
            ).json()["outcome"]
            == "verified"
        )
    finally:
        co.close()


def test_a_sandbox_session_has_no_photograph_steps_and_no_session_can_be_driven_by_another_companys_link(
    rt_url: str, owner_url: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    similarity(monkeypatch, 0.9)
    co = Company(rt_url)
    try:
        publish(co)
        server = co.sandbox_server()
        sandbox = co.http.post(
            "/v1/verify-api/verification-sessions",
            headers={**server, "Idempotency-Key": uid()},
            json={
                "customer_reference": "t-1",
                "country": "GB",
                "purpose_code": "customer_onboarding",
            },
        ).json()
        who = Customer(co, sandbox)
        assert who.get().json()["live"] is False
        for suffix, body in (
            ("/consent", {"consented": True, "notice_version": "x"}),
            ("/nonce", None),
        ):
            r = who.post(suffix, body)
            assert r.status_code == 403 and code(r) == "ENVIRONMENT_MISMATCH", suffix
        # a made-up link is the same single answer as ever
        assert (
            co.http.post("/v1/verify-api/hosted/zvl_" + "a" * 40 + "/nonce", json={}).status_code
            == 404
        )
    finally:
        co.close()


def test_the_name_typed_must_be_on_the_document_or_nothing_is_decided_and_no_try_is_spent(
    rt_url: str, owner_url: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    similarity(monkeypatch, 0.9)  # the faces match: only the name is in question
    co = Company(rt_url)
    try:
        bearer = go_production(co)
        publish(co)
        view = create(co, bearer).json()
        who = Customer(co, view)
        assert who.notice().status_code == 200

        # a name the document clearly contradicts: corrected and sent again, nothing decided or spent
        who.typed_name = "John Smith"
        wrong = who.attempt()
        assert wrong.status_code == 422 or wrong.status_code == 409, wrong.text
        assert code(wrong) == "CAPTURE_REFUSED" and "name" in wrong.text
        # a photograph the reading could not use: the same, with a different message
        PAGE["text"] = ""
        who.typed_name = "Anna Mueller"
        unread = who.attempt()
        assert code(unread) == "CAPTURE_REFUSED" and "could not be found" in unread.text
        # no name at all is not allowed
        nonce = who.post("/nonce").json()["nonce"]
        body = {
            "nonce": nonce,
            "captured_at": datetime.now(UTC).isoformat(),
            "image_base64": base64.b64encode(photo()).decode(),
            "selfie_base64": base64.b64encode(photo()).decode(),
        }
        assert who.post("/capture", body).status_code == 422

        # tries were not spent, and the right name on a readable document is approved
        PAGE["text"] = (
            "UNITED KINGDOM DRIVING LICENCE 1. MUELLER 2. ANNA 3. 01.02.1990 4a. 01.01.2020 4b. 01.01.2030 5. MUELLER9990101AB1CD 8. 1 HIGH STREET LONDON"
        )
        done = who.attempt().json()
        assert done["done"] is True, done
        decision = co.http.get(
            f"/v1/verify-api/verification-sessions/{view['session_id']}/decision", headers=bearer
        ).json()
        assert decision["outcome"] == "verified"
    finally:
        co.close()


# ---------------------------------------------------------------------------------------------------------- the head-turn challenge (CR-185)

PLAN: dict[str, list[float]] = {"offsets": []}


def turns(asked: list[str], *, start: float = 0.02) -> list[float]:
    """The nose offsets of a person who does what is asked: straight, each turn held and returned from."""
    side = {"left": 0.3, "right": -0.3}
    out = [start, start]
    for d in asked:
        out += [start + side[d] / 2, start + side[d], start + side[d], start + 0.01, start]
    return out


@pytest.fixture
def challenge_on(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("ZID_VERIFY_ACTIVE_LIVENESS", "on")

    async def frames(pictures: list[bytes], **_: Any) -> list[dict[str, Any]]:
        offs = PLAN["offsets"]
        assert len(offs) == len(pictures)
        return [
            {
                "faces": 1,
                "landmarks": [[100, 100], [160, 100], [130 + o * 60, 125], [110, 150], [150, 150]],
                "similarity": 0.6,
            }
            for o in offs
        ]

    monkeypatch.setattr(face_lab, "frames", frames)


def challenged(who: Customer, follow: bool) -> Any:
    """One attempt with the recording: what the server asked for (or a still face when `follow` is false)."""
    answer = who.post("/nonce").json()
    asked = answer["challenge"]
    assert len(asked) == 3 and set(asked) <= {"left", "right"}
    PLAN["offsets"] = turns(asked) if follow else [0.02] * 17
    frames = [
        {"t_ms": i * 300, "image_base64": base64.b64encode(photo()).decode()}
        for i in range(len(PLAN["offsets"]))
    ]
    return who.post(
        "/capture",
        {
            "nonce": answer["nonce"],
            "captured_at": datetime.now(UTC).isoformat(),
            "image_base64": base64.b64encode(photo()).decode(),
            "selfie_base64": base64.b64encode(photo()).decode(),
            "name": who.typed_name,
            "liveness_frames": frames,
        },
    )


def test_a_person_who_follows_the_head_turn_instructions_is_verified_and_the_decision_says_so_and_that_it_is_uncertified(
    rt_url: str, owner_url: str, monkeypatch: pytest.MonkeyPatch, challenge_on: None
) -> None:
    similarity(monkeypatch, 0.9)
    co = Company(rt_url)
    try:
        bearer = go_production(co)
        publish(co)
        view = create(co, bearer).json()
        who = Customer(co, view)
        assert who.get().json()["liveness"] is True  # the page is told to ask for the recording
        assert who.notice().status_code == 200
        done = challenged(who, follow=True).json()
        assert done["done"] is True, done
        decision = co.http.get(
            f"/v1/verify-api/verification-sessions/{view['session_id']}/decision", headers=bearer
        ).json()
        assert decision["outcome"] == "verified"
        assert decision["checks"] == [
            {"method": "document_name", "result": "pass"},
            {"method": "active_liveness", "result": "pass"},
            {"method": "face_match", "result": "pass"},
        ]
        assert decision["assurance"] == {
            "scheme": "zoikoid-proofing",
            "level": "FACE_MATCH_CHALLENGE_LIVENESS",
        }
    finally:
        co.close()


def test_a_still_face_does_not_pass_the_challenge_it_is_a_retake_that_spends_a_try_and_then_inconclusive_never_not_verified(
    rt_url: str, owner_url: str, monkeypatch: pytest.MonkeyPatch, challenge_on: None
) -> None:
    similarity(monkeypatch, 0.9)  # the faces match: only the head turns are in question
    co = Company(rt_url)
    try:
        bearer = go_production(co)
        publish(co)
        view = create(co, bearer).json()
        who = Customer(co, view)
        assert who.notice().status_code == 200
        first = challenged(who, follow=False).json()
        assert (
            first["done"] is False
            and first["retry"] is True
            and first["reason"] == "LIVENESS_NOT_CONFIRMED"
        ), first
        assert first["attempts_left"] == 2
        # a recording missing altogether is refused and spends nothing
        nonce = who.post("/nonce").json()["nonce"]
        none = who.post("/capture", {"nonce": nonce, "captured_at": datetime.now(UTC).isoformat(), "image_base64": base64.b64encode(photo()).decode(), "selfie_base64": base64.b64encode(photo()).decode(), "name": who.typed_name})  # fmt: skip
        assert none.status_code == 422
        assert challenged(who, follow=False).json()["attempts_left"] == 1
        last = challenged(who, follow=False).json()
        assert last == {"done": True, "closed": True, "return_origin": None}
        decision = co.http.get(
            f"/v1/verify-api/verification-sessions/{view['session_id']}/decision", headers=bearer
        ).json()
        assert decision["outcome"] == "inconclusive" and decision["assurance"] is None
        assert {"method": "active_liveness", "result": "inconclusive"} in decision["checks"]
        assert "not_verified" not in str(decision) and "fraud" not in str(decision).lower()
    finally:
        co.close()


def global_policy_on(co: Company) -> None:
    """The owners accept the built-in global policy in writing: a country with no policy of its own (here US) is served by it; GB keeps its own."""
    state = co.http.app.state  # type: ignore[attr-defined]
    table = idv_policy.parse({"markets": {"GLOBAL": face_policy()}})
    state.idv_global_policy_ack = idv_policy_file.GLOBAL_POLICY_ACK
    state.idv_global_policy = lambda: table["GLOBAL"]


def pause_global(co: Company, *, by: str) -> None:
    now = datetime.now(UTC)
    s = sp.Suspension(
        suspension_id="pause-global-idv",
        version=1,
        scope=sp.Scope(
            provider=suspension_service.GLOBAL_POLICY_PROVIDER,
            service_id=suspension_service.GLOBAL_POLICY_SERVICE,
        ),
        trigger=sp.Trigger.MANUAL,
        status=sp.Status.ACTIVE,
        reason="Pausing the global identity policy while a threshold is reviewed",
        evidence_ref="INC-1001",
        effective_at=now,
        recorded_by=by,
        recorded_at=now,
    )

    async def go() -> None:
        async with operator_tx(co.rt_url) as c:
            await suspension_service.apply_suspension(c, s, now=now)

    asyncio.run(go())


def resume_global(co: Company, *, by: str) -> None:
    async def go() -> None:
        async with operator_tx(co.rt_url) as c:
            await suspension_service.lift_suspension(
                c,
                "pause-global-idv",
                by=by,
                reason="The review is finished and the threshold stands",
                evidence_ref="INC-1001",
                now=datetime.now(UTC),
            )

    asyncio.run(go())


def test_an_operator_pause_of_the_global_policy_stops_new_checks_there_and_nowhere_else(
    rt_url: str, owner_url: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    similarity(monkeypatch, 0.6)
    co = Company(rt_url)
    try:
        bearer = go_production(co)
        publish(co)
        global_policy_on(co)
        us = Customer(co, create(co, bearer, country="US").json())
        gb = Customer(co, create(co, bearer, country="GB").json())
        assert us.get().json()["available"] is True and gb.get().json()["available"] is True

        pause_global(co, by=uid())
        # a country served by the global policy is paused at once: the page says it is not available, and no step can start
        assert us.get().json()["available"] is False
        refused = us.post("/consent", {"consented": True, "notice_version": "any"})
        assert code(refused) == "MARKET_NOT_ENABLED"
        # a country with a policy of its own is not touched
        assert gb.get().json()["available"] is True

        resume_global(co, by=uid())
        assert us.get().json()["available"] is True
    finally:
        co.close()


def production_app_id(co: Company) -> str:
    apps = co.http.get("/v1/verify-api/applications", headers=co.h).json()["items"]
    return next(a["application_id"] for a in apps if a["environment"] == "PRODUCTION")


def test_a_name_the_company_sends_is_the_one_the_document_is_held_to_and_is_gone_when_the_person_is_done(
    rt_url: str, owner_url: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    similarity(monkeypatch, 0.6)
    co = Company(rt_url)
    try:
        bearer = go_production(co)
        publish(co)

        # the company's name is not the document's: whatever the person types, the document must carry the COMPANY's name, so a borrowed document is refused
        other = Customer(co, create(co, bearer, expected_name="Robert Smithson").json())
        assert other.get().json()["name"] == "company"
        assert other.notice().status_code == 200
        other.typed_name = (
            "Anna Mueller"  # the name that IS on the document: ignored, the company's name decides
        )
        refused = other.attempt()
        assert refused.status_code == 422 and code(refused) == "CAPTURE_REFUSED"

        # the right name: nobody types anything, the decision lists the name check, and the name is never in any answer
        view = create(co, bearer, expected_name="Anna Mueller", customer_reference="cust-2").json()
        who = Customer(co, view)
        who.typed_name = None
        ctx = who.get().json()
        assert ctx["name"] == "company" and "Mueller" not in str(ctx) and "Mueller" not in str(view)
        assert who.notice().status_code == 200
        done = who.attempt()
        assert done.status_code == 200, done.text
        decision = co.http.get(
            f"/v1/verify-api/verification-sessions/{view['session_id']}/decision", headers=bearer
        ).json()
        assert decision["outcome"] == "verified"
        assert [c["method"] for c in decision["checks"]] == ["document_name", "face_match"]
        shown = co.http.get(
            f"/v1/verify-api/verification-sessions/{view['session_id']}", headers=bearer
        ).text
        assert "Mueller" not in shown
        # held only until the person has finished
        left = rows(
            owner_url,
            "SELECT count(*) FROM verify.api_session WHERE session_id = :s AND expected_name IS NOT NULL",
            s=view["session_id"],
        )
        assert left[0][0] == 0
    finally:
        co.close()


def test_with_the_name_check_off_nobody_types_a_name_and_the_decision_lists_no_name_check(
    rt_url: str, owner_url: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    similarity(monkeypatch, 0.6)
    co = Company(rt_url)
    try:
        bearer = go_production(co)
        publish(co)
        app_id = production_app_id(co)
        # on by default
        assert Customer(co, create(co, bearer).json()).get().json()["name"] == "person"
        off = co.http.put(
            f"/v1/verify-api/applications/{app_id}/settings",
            headers=co.h,
            json={"name_check_required": False},
        )
        assert off.status_code == 200 and off.json()["name_check_required"] is False

        view = create(co, bearer, customer_reference="cust-3").json()
        who = Customer(co, view)
        who.typed_name = None
        assert who.get().json()["name"] == "none"
        assert who.notice().status_code == 200
        assert who.attempt().status_code == 200
        decision = co.http.get(
            f"/v1/verify-api/verification-sessions/{view['session_id']}/decision", headers=bearer
        ).json()
        assert decision["outcome"] == "verified"
        assert [c["method"] for c in decision["checks"]] == [
            "face_match"
        ]  # no name check ran, so none is claimed

        # a company that sends a name still gets the check, whatever the setting says
        named = Customer(co, create(co, bearer, expected_name="Anna Mueller").json())
        assert named.get().json()["name"] == "company"
    finally:
        co.close()


def test_a_sandbox_application_refuses_a_name_and_an_invalid_name_is_refused(
    rt_url: str, owner_url: str
) -> None:
    co = Company(rt_url)
    try:
        bearer = co.ready()  # a sandbox application's bearer
        refused = create(co, bearer, expected_name="Anna Mueller")
        assert refused.status_code in (400, 422) and code(refused) == "VALIDATION_FAILED"
        too_short = create(co, bearer, expected_name="A")
        assert too_short.status_code in (400, 422)
    finally:
        co.close()


def test_a_step_of_the_check_keeps_the_link_open_longer_and_opening_it_does_not(
    rt_url: str, owner_url: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    """CR-192: the page is told the seconds left, and only a step of the check moves the link's end."""
    similarity(monkeypatch, 0.6)
    co = Company(rt_url)
    try:
        bearer = go_production(co)
        publish(co)
        who = Customer(co, create(co, bearer).json())

        async def move() -> None:
            async with engine(owner_url) as eng, eng.begin() as c:
                await c.execute(
                    text(
                        "UPDATE verify.api_session SET launch_expires_at = now() + interval '5 minutes' WHERE launch_token_hash IS NOT NULL"
                    )
                )

        def shorten() -> None:
            # as if the link was made a while ago: five minutes left, with room before its limit
            asyncio.run(move())

        shorten()
        assert who.post(":open").json()["link_seconds_left"] <= 300
        answer = who.notice()
        assert answer.status_code == 200, answer.text
        assert 1700 < who.post(":open").json()["link_seconds_left"] <= 1800  # the consent moved it
        shorten()
        assert 1700 < who.post("/nonce", {}).json()["link_seconds_left"] <= 1800
    finally:
        co.close()


# ---- the edited-document check (CR-196)


def measurements(monkeypatch: pytest.MonkeyPatch, mode: str, **found: Any) -> None:
    """Switch the check on in `mode`, with a photo service that reports `found` about every document photograph."""
    monkeypatch.setenv("ZID_VERIFY_DOC_INTEGRITY", mode)

    async def measure(raw: bytes, **_: Any) -> di.Measurements:
        base: dict[str, Any] = {
            "software": (),
            "ai_markers": (),
            "codes": (),
            "ela_outlier_fraction": 0.001,
            "copy_move_matches": 2,
            "screen_peak": 5.0,
        }
        return di.Measurements(**{**base, **found})

    monkeypatch.setattr(integrity_app, "measure", measure)


@pytest.mark.parametrize(
    ("mode", "found"),
    [
        ("enforce", {}),
        ("shadow", {"ai_markers": ("GENERATOR_NAME",)}),
        ("shadow", {"software": ("Snapseed 2.0",)}),
        ("off", {"ai_markers": ("GENERATOR_NAME",)}),
    ],
)
def test_a_clean_photograph_and_anything_seen_while_not_enforcing_is_verified_as_before(
    rt_url: str,
    owner_url: str,
    monkeypatch: pytest.MonkeyPatch,
    mode: str,
    found: dict[str, Any],
) -> None:
    similarity(monkeypatch, 0.6)
    measurements(monkeypatch, mode, **found)
    co = Company(rt_url)
    try:
        bearer = go_production(co)
        publish(co)
        view = create(co, bearer).json()
        who = Customer(co, view)
        assert who.notice().status_code == 200
        assert who.attempt().json() == {"done": True, "closed": False, "return_origin": None}
        decision = co.http.get(
            f"/v1/verify-api/verification-sessions/{view['session_id']}/decision", headers=bearer
        ).json()
        assert decision["outcome"] == "verified" and decision["reason_codes"] == REASON_MATCH
    finally:
        co.close()


def test_a_photograph_saved_by_an_image_editor_goes_to_a_person_even_though_the_face_matches(
    rt_url: str, owner_url: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    similarity(monkeypatch, 0.9)
    measurements(monkeypatch, "enforce", software=("Snapseed 2.0",))
    co = Company(rt_url)
    try:
        bearer = go_production(co)
        publish(co)
        view = create(co, bearer).json()
        who = Customer(co, view)
        assert who.notice().status_code == 200
        answer = who.attempt().json()
        assert answer["done"] is True and answer["review"] is True
        decision = co.http.get(
            f"/v1/verify-api/verification-sessions/{view['session_id']}/decision", headers=bearer
        ).json()
        assert decision["outcome"] == "review_required"
        assert decision["reason_codes"] == ["DOCUMENT_SENT_FOR_REVIEW"]
        assert "snapseed" not in str(decision).lower()
        # the company's reviewers are told why, on the case
        tenant = uuid.UUID(co.o.tenant)
        told = rows(
            owner_url,
            "SELECT summary FROM verify.api_review_evidence WHERE tenant_id = :t AND kind = 'document_integrity'",
            t=tenant,
        )
        assert [r[0] for r in told] == [{"findings": ["SAVED_BY_AN_IMAGE_EDITOR"]}]
        # no identity claim was left behind for a check nobody has decided
        assert (
            rows(
                owner_url,
                "SELECT count(*) FROM verify.idv_case_claim WHERE tenant_id = :t",
                t=tenant,
            )[0][0]
            == 0
        )
    finally:
        co.close()


@pytest.mark.parametrize(
    "found",
    [
        {"ai_markers": ("IPTC_TRAINED_ALGORITHMIC_MEDIA",)},
        {"software": ("Adobe Photoshop 25.0",)},
        {"software": ("Canva",)},
    ],
)
def test_a_photograph_from_an_ai_photoshop_or_canva_is_refused_before_any_face_is_compared(
    rt_url: str, owner_url: str, monkeypatch: pytest.MonkeyPatch, found: dict[str, Any]
) -> None:
    similarity(monkeypatch, 0.9)
    compared: list[int] = []
    real = partner_capture.face_against_document

    async def watch(**kw: Any) -> Any:
        compared.append(1)
        return await real(**kw)

    monkeypatch.setattr(partner_capture, "face_against_document", watch)
    measurements(monkeypatch, "enforce", **found)
    co = Company(rt_url)
    try:
        bearer = go_production(co)
        publish(co)
        view = create(co, bearer).json()
        who = Customer(co, view)
        assert who.notice().status_code == 200
        refused = who.attempt()
        assert refused.status_code >= 400 and code(refused) == "CAPTURE_REFUSED"
        said = refused.text.lower()
        for never in ("edited", "fake", "generated", "fraud"):
            assert never not in said
        assert compared == []
        got = co.http.get(
            f"/v1/verify-api/verification-sessions/{view['session_id']}", headers=bearer
        ).json()
        assert got["status"] == "capture_started"  # still waiting: nothing decided, no try spent
    finally:
        co.close()


def test_when_the_check_is_enforced_and_cannot_run_nobody_is_verified_automatically(
    rt_url: str, owner_url: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    similarity(monkeypatch, 0.9)
    monkeypatch.setenv("ZID_VERIFY_DOC_INTEGRITY", "enforce")

    async def down(raw: bytes, **_: Any) -> Any:
        raise ImagingUnavailable()

    monkeypatch.setattr(integrity_app, "measure", down)
    co = Company(rt_url)
    try:
        bearer = go_production(co)
        publish(co)
        who = Customer(co, create(co, bearer).json())
        assert who.notice().status_code == 200
        assert who.attempt().json()["review"] is True
    finally:
        co.close()


@pytest.mark.parametrize(
    ("expiry", "digits", "outcome", "reasons"),
    [
        ("2001-01-01", "PASS", "inconclusive", ["DOCUMENT_EXPIRED"]),
        ("2999-01-01", "PASS", "verified", REASON_MATCH),
        (
            "2001-01-01",
            "FAIL",
            "verified",
            REASON_MATCH,
        ),  # a reading whose check digits do not hold says nothing about the date
    ],
)
def test_an_expired_document_is_refused_when_its_machine_readable_date_can_be_trusted(
    rt_url: str,
    owner_url: str,
    monkeypatch: pytest.MonkeyPatch,
    expiry: str,
    digits: str,
    outcome: str,
    reasons: list[str],
) -> None:
    similarity(monkeypatch, 0.9)
    real = partner_capture.clean_and_read

    async def with_lines(raw: bytes, **kw: Any) -> Any:
        clean, reading = await real(raw, **kw)
        return clean, DocumentReading(
            {**reading.checks, "MRZ_READABLE": "PASS", "MRZ_CHECK_DIGITS": digits},
            {"expiry_date": expiry},
            (),
        )

    monkeypatch.setattr(partner_capture, "clean_and_read", with_lines)
    co = Company(rt_url)
    try:
        bearer = go_production(co)
        publish(co)
        view = create(co, bearer).json()
        who = Customer(co, view)
        assert who.notice().status_code == 200
        answer = who.attempt()
        assert answer.status_code == 200 and answer.json()["done"] is True, answer.text
        decision = co.http.get(
            f"/v1/verify-api/verification-sessions/{view['session_id']}/decision", headers=bearer
        ).json()
        assert decision["outcome"] == outcome and decision["reason_codes"] == reasons
    finally:
        co.close()
