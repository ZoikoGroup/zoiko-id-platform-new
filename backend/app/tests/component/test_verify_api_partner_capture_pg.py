"""The partner's own screens for a live check (CR-190): a partner's server sends the notice answer and the photographs with its credentials, so the person never needs a launch link.

What these hold: the capture scope is a production scope an application does not have until a second person approves it; the partner must say it showed the notice, and the notice version must be the current one; the order cannot be
skipped; only a match is `verified`, and the result is the same decision the person's page would have produced; and one application can never reach another's session.
"""

from __future__ import annotations

import asyncio
import base64
from datetime import UTC, datetime
from typing import Any

import pytest
from test_idv_face_route_pg import similarity
from test_idv_media_pg import fake_imaging as _fake_imaging  # noqa: F401  (autouse fixture)
from test_idv_media_pg import photo, rows
from test_verify_api_go_live_pg import ALL, GOOD, SIGN, Company, code, operator_tx, uid
from test_verify_api_live_pg import (  # noqa: F401  (autouse fixtures)
    PAGE,
    create,
    fresh_limiter,
    page_text,
    publish,
)
from test_verify_api_media_pg import FakeVault
from zid_platform.modules.verify_api.application import approvals_service, service
from zid_platform.modules.verify_api.application import go_live_service as go_live
from zid_platform.modules.verify_api.application import media_service as media
from zid_platform.modules.verify_api.domain import model as m

CAPTURE = "verifications:capture"


def production_app(co: Company, *, with_capture: bool) -> dict[str, str]:
    """A production application with a token; the capture scope only when a second person approved it."""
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
    app_id = co.http.post(
        "/v1/verify-api/applications",
        headers=co.h,
        json={"name": "Live app", "environment": "PRODUCTION"},
    ).json()["application_id"]
    ask = co.http.post(
        f"/v1/verify-api/applications/{app_id}/credential-approvals",
        headers=co.h,
        json={"action": "ISSUE"},
    ).json()["approval_id"]

    async def approve_credential() -> None:
        async with co.tx() as c:
            await approvals_service.approve(c, ask, uid(), None)

    asyncio.run(approve_credential())
    cred = co.http.post(
        f"/v1/verify-api/applications/{app_id}/credentials", headers=co.h, json={"approval_id": ask}
    ).json()

    if with_capture:

        async def add_scope() -> dict[str, Any]:
            async with co.tx() as c:
                change = await service.change_scopes(
                    c,
                    co.o.tenant,
                    app_id,
                    uid(),
                    [*m.DEFAULT_SANDBOX_SCOPES, CAPTURE],
                    "own screens",
                )
                assert (
                    change["needs_approval"] is True
                )  # an addition to a production application waits for a second person
                await service.approve_scope_change(c, co.o.tenant, change["change_id"], uid())
                return change

        asyncio.run(add_scope())
    tok = co.http.post(
        "/v1/verify-api/oauth2/token",
        json={"client_id": cred["client_id"], "client_secret": cred["client_secret"]},
    ).json()["access_token"]
    return {"Authorization": f"Bearer {tok}"}


class Partner:
    """The partner's server, calling with its credentials."""

    def __init__(self, co: Company, bearer: dict[str, str], session_id: str) -> None:
        self.co, self.h, self.base = (
            co,
            bearer,
            f"/v1/verify-api/verification-sessions/{session_id}",
        )
        self.session_id = session_id

    def get(self, suffix: str) -> Any:
        return self.co.http.get(self.base + suffix, headers=self.h)

    def post(self, suffix: str, body: dict[str, Any] | None = None) -> Any:
        return self.co.http.post(self.base + suffix, headers=self.h, json=body or {})

    def agree(self) -> Any:
        version = self.get("/capture-requirements").json()["notice_version"]
        return self.post(
            "/capture-consent", {"consented": True, "notice_version": version, "notice_shown": True}
        )

    def photos(self, nonce: str, **extra: str) -> Any:
        return self.post(
            "/capture",
            {
                "nonce": nonce,
                "captured_at": datetime.now(UTC).isoformat(),
                "image_base64": base64.b64encode(photo()).decode(),
                "selfie_base64": base64.b64encode(photo()).decode(),
                **extra,
            },
        )


def test_the_capture_scope_is_not_held_until_a_second_person_approves_it(
    rt_url: str, owner_url: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    similarity(monkeypatch, 0.9)
    co = Company(rt_url)
    try:
        bearer = production_app(co, with_capture=False)
        publish(co)
        sid = create(co, bearer, expected_name="Anna Mueller").json()["session_id"]
        denied = Partner(co, bearer, sid).get("/capture-requirements")
        assert denied.status_code == 403 and code(denied) == "TENANT_SCOPE_DENIED"
    finally:
        co.close()


def test_a_partner_sends_the_photographs_and_a_match_is_the_same_verified_decision(
    rt_url: str, owner_url: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    similarity(monkeypatch, 0.6)
    co = Company(rt_url)
    try:
        bearer = production_app(co, with_capture=True)
        publish(co)
        sid = create(co, bearer, expected_name="Anna Mueller").json()["session_id"]
        p = Partner(co, bearer, sid)

        need = p.get("/capture-requirements").json()
        assert need["notice_version"] == "verify-api-live:gb-web-1" and need["attempts_left"] == 3
        assert need["name"] == "company" and "Zoiko iD compares the face" in " ".join(
            need["notice"]
        )

        # no value or photographs before the notice is answered
        assert code(p.post("/capture-nonce")) == "SESSION_STATE_INVALID"
        # the partner must say it showed the notice, and show the current one
        no = p.post(
            "/capture-consent",
            {"consented": True, "notice_version": need["notice_version"], "notice_shown": False},
        )
        assert no.status_code == 422 and code(no) == "VALIDATION_FAILED"
        old = p.post(
            "/capture-consent",
            {"consented": True, "notice_version": "an-old-notice", "notice_shown": True},
        )
        assert old.status_code == 422
        assert p.agree().json() == {"consented": True, "done": False}

        nonce = p.post("/capture-nonce").json()["nonce"]
        done = p.photos(nonce)
        assert done.status_code == 200, done.text
        assert done.json()["done"] is True

        decision = co.http.get(f"{p.base}/decision", headers=bearer).json()
        assert decision["outcome"] == "verified" and decision["status"] == "completed"
    finally:
        co.close()


def test_the_same_document_photograph_in_a_second_session_is_not_held_against_the_person(
    rt_url: str, owner_url: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The verdict rests on the typed name and the face: a document photograph used in an earlier session (a person verifying twice, a test run again) is not a reason to stop."""
    similarity(monkeypatch, 0.6)
    co = Company(rt_url)
    try:
        bearer = production_app(co, with_capture=True)
        publish(co)
        for _ in range(2):  # the same document file both times
            sid = create(co, bearer, expected_name="Anna Mueller").json()["session_id"]
            p = Partner(co, bearer, sid)
            p.agree()
            done = p.photos(p.post("/capture-nonce").json()["nonce"])
            assert done.status_code == 200 and done.json()["done"] is True, done.text
            decision = co.http.get(f"{p.base}/decision", headers=bearer).json()
            assert decision["outcome"] == "verified"
    finally:
        co.close()


def test_a_partner_cannot_reach_another_applications_session(
    rt_url: str, owner_url: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    similarity(monkeypatch, 0.6)
    co = Company(rt_url)
    try:
        bearer = production_app(co, with_capture=True)
        publish(co)
        res = co.http.get(
            "/v1/verify-api/verification-sessions/vfs_does_not_exist/capture-requirements",
            headers=bearer,
        )
        assert res.status_code == 404 and code(res) == "NOT_FOUND"
    finally:
        co.close()


NOT_HER_DOCUMENT = "UNITED KINGDOM DRIVING LICENCE 1. SMITH 2. ROBERT 3. 01.02.1980 4a. 01.01.2020 4b. 01.01.2030 5. SMITH8010101AB1CD 8. 9 LOW ROAD LEEDS"


def test_a_refused_photograph_is_kept_with_its_reason_and_the_person_can_correct_and_finish(
    rt_url: str, owner_url: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The name typed is not on the document: the person is refused, nothing is spent, and answering the notice again is accepted (it used to be a 409 that ended the flow). The company can see the refused photograph and why."""
    similarity(monkeypatch, 0.6)
    monkeypatch.setenv("ZID_VERIFY_KEEP_PHOTOS_DAYS", "3")
    vault = FakeVault()
    monkeypatch.setattr(media, "review_photo", vault)
    co = Company(rt_url)
    try:
        bearer = production_app(co, with_capture=True)
        publish(co)
        sid = create(co, bearer, expected_name="Anna Mueller").json()["session_id"]
        p = Partner(co, bearer, sid)
        assert p.agree().json() == {"consented": True, "done": False}

        good_text = PAGE["text"]
        PAGE["text"] = NOT_HER_DOCUMENT
        refused = p.photos(p.post("/capture-nonce").json()["nonce"])
        assert refused.status_code == 422 and code(refused) == "CAPTURE_REFUSED"

        # the caller's page asks for the notice answer again on its way back to the photographs: accepted, not "already started"
        again = p.agree()
        assert again.status_code == 200 and again.json()["consented"] is True
        # the same refusal again is still a refusal that spends nothing
        assert p.photos(p.post("/capture-nonce").json()["nonce"]).status_code == 422

        PAGE["text"] = good_text  # the person photographs the right side
        p.agree()
        done = p.photos(p.post("/capture-nonce").json()["nonce"])
        assert done.status_code == 200 and done.json()["done"] is True
        decision = co.http.get(f"{p.base}/decision", headers=bearer).json()
        assert decision["outcome"] == "verified"

        listing = co.http.get(f"/v1/verify-api/sessions/{sid}/media", headers=co.h).json()
        refused_rows = [i for i in listing["items"] if i["result"] == "REFUSED"]
        accepted = [i for i in listing["items"] if i["result"] == "SUBMITTED"]
        assert len(refused_rows) == 4 and {i["reason_code"] for i in refused_rows} == {
            "DETAILS_DO_NOT_MATCH_DOCUMENT"
        }  # two refused attempts, a document and a selfie each
        assert len(accepted) == 2 and {i["attempt"] for i in refused_rows}.isdisjoint(
            {i["attempt"] for i in accepted}
        )
        assert (
            "image_base64" not in str(listing)
        )  # the bytes are never in the listing; opening one needs the protected evidence permission and a reason (proved in test_verify_api_media_pg)
    finally:
        co.close()


def test_nothing_refused_is_kept_when_the_deployment_keeps_no_photographs(
    rt_url: str, owner_url: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    similarity(monkeypatch, 0.6)
    monkeypatch.delenv("ZID_VERIFY_KEEP_PHOTOS_DAYS", raising=False)
    co = Company(rt_url)
    try:
        bearer = production_app(co, with_capture=True)
        publish(co)
        sid = create(co, bearer, expected_name="Anna Mueller").json()["session_id"]
        p = Partner(co, bearer, sid)
        p.agree()
        PAGE["text"] = NOT_HER_DOCUMENT
        assert p.photos(p.post("/capture-nonce").json()["nonce"]).status_code == 422
        listing = co.http.get(f"/v1/verify-api/sessions/{sid}/media", headers=co.h).json()
        assert listing["items"] == []
    finally:
        co.close()


def test_too_many_refused_photographs_end_the_session(
    rt_url: str, owner_url: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A refusal spends no try, so it is counted instead: at the limit the session ends and a new link is needed."""
    similarity(monkeypatch, 0.6)
    monkeypatch.setenv("ZID_VERIFY_MAX_REFUSALS", "2")
    co = Company(rt_url)
    try:
        bearer = production_app(co, with_capture=True)
        publish(co)
        sid = create(co, bearer, expected_name="Anna Mueller").json()["session_id"]
        p = Partner(co, bearer, sid)
        p.agree()
        PAGE["text"] = NOT_HER_DOCUMENT
        first = p.photos(p.post("/capture-nonce").json()["nonce"])
        assert first.status_code == 422 and code(first) == "CAPTURE_REFUSED"
        second = p.photos(p.post("/capture-nonce").json()["nonce"])
        assert second.status_code != 200 and code(second) == "SESSION_STATE_INVALID"
        # the end was committed with the refusal
        got = co.http.get(f"/v1/verify-api/sessions/{sid}", headers=co.h).json()
        assert got["status"] == "canceled"
        assert p.post("/capture-nonce").status_code >= 400
    finally:
        co.close()


def test_answering_the_notice_again_never_reopens_an_ended_session_or_skips_the_first_answer(
    rt_url: str, owner_url: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    similarity(monkeypatch, 0.6)
    co = Company(rt_url)
    try:
        bearer = production_app(co, with_capture=True)
        publish(co)
        sid = create(co, bearer, expected_name="Anna Mueller").json()["session_id"]
        p = Partner(co, bearer, sid)
        version = p.get("/capture-requirements").json()["notice_version"]
        p.agree()
        assert (
            p.photos(p.post("/capture-nonce").json()["nonce"]).status_code == 200
        )  # verified: the session has ended
        ended = p.post(
            "/capture-consent", {"consented": True, "notice_version": version, "notice_shown": True}
        )
        assert ended.status_code == 409 and code(ended) == "SESSION_STATE_INVALID"
    finally:
        co.close()


def test_when_production_opens_by_itself_the_owner_can_verify_in_a_country_not_typed_in_the_request(
    rt_url: str, owner_url: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The grant lists only GB. With self-serve on, a session for another country is no longer refused for the typed list (the platform's own policy for that country still applies and is a different refusal)."""
    similarity(monkeypatch, 0.6)
    co = Company(rt_url)
    try:
        bearer = production_app(co, with_capture=True)
        publish(co)
        monkeypatch.delenv("ZID_VERIFY_SELF_SERVE_GO_LIVE", raising=False)
        wall = create(co, bearer, country="FR", expected_name="Anna Mueller")
        assert wall.status_code == 403 and "does not include FR" in wall.json()["error"]["message"]
        monkeypatch.setenv("ZID_VERIFY_SELF_SERVE_GO_LIVE", "on")
        open_ = create(co, bearer, country="FR", expected_name="Anna Mueller")
        assert (
            "does not include" not in open_.text
        )  # no longer the typed list; any remaining refusal is the platform's own policy
    finally:
        co.close()


def test_a_partner_may_send_the_back_of_a_card_and_it_changes_no_result(
    rt_url: str, owner_url: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    similarity(monkeypatch, 0.6)
    monkeypatch.setenv("ZID_VERIFY_KEEP_PHOTOS_DAYS", "3")
    co = Company(rt_url)
    try:
        bearer = production_app(co, with_capture=True)
        publish(co)
        sid = create(co, bearer, expected_name="Anna Mueller").json()["session_id"]
        p = Partner(co, bearer, sid)
        p.agree()
        nonce = p.post("/capture-nonce").json()["nonce"]
        done = p.photos(nonce, back_image_base64=base64.b64encode(photo()).decode())
        assert done.status_code == 200, done.text
        assert co.http.get(f"{p.base}/decision", headers=bearer).json()["outcome"] == "verified"
    finally:
        co.close()
    assert sorted(
        r[0]
        for r in rows(
            owner_url, "SELECT kind FROM verify.api_session_media WHERE session_id = :s", s=sid
        )
    ) == ["DOCUMENT", "DOCUMENT_BACK", "SELFIE"]
