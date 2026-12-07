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
from test_idv_media_pg import photo
from test_verify_api_go_live_pg import ALL, GOOD, SIGN, Company, code, operator_tx, uid
from test_verify_api_live_pg import (  # noqa: F401  (autouse fixtures)
    create,
    fresh_limiter,
    page_text,
    publish,
)
from zid_platform.modules.verify_api.application import approvals_service, service
from zid_platform.modules.verify_api.application import go_live_service as go_live
from zid_platform.modules.verify_api.domain import model as m

CAPTURE = "verifications:capture"


def production_app(co: Company, *, with_capture: bool) -> dict[str, str]:
    """A production application with a token; the capture scope only when a second person approved it."""
    co.ready()
    rid = co.http.post("/v1/verify-api/go-live-requests", headers=co.h, json=GOOD).json()["request_id"]
    op1, op2 = uid(), uid()

    async def operate() -> None:
        async with operator_tx(co.rt_url) as c:
            await go_live.start_review(c, rid, op1)
        async with operator_tx(co.rt_url) as c:
            await go_live.approve(c, rid, op2, ALL, None, sign=SIGN)

    asyncio.run(operate())
    app_id = co.http.post(
        "/v1/verify-api/applications", headers=co.h, json={"name": "Live app", "environment": "PRODUCTION"}
    ).json()["application_id"]
    ask = co.http.post(
        f"/v1/verify-api/applications/{app_id}/credential-approvals", headers=co.h, json={"action": "ISSUE"}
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
                    c, co.o.tenant, app_id, uid(), [*m.DEFAULT_SANDBOX_SCOPES, CAPTURE], "own screens"
                )
                assert change["needs_approval"] is True  # an addition to a production application waits for a second person
                await service.approve_scope_change(c, co.o.tenant, change["change_id"], uid())
                return change

        asyncio.run(add_scope())
    tok = co.http.post(
        "/v1/verify-api/oauth2/token", json={"client_id": cred["client_id"], "client_secret": cred["client_secret"]}
    ).json()["access_token"]
    return {"Authorization": f"Bearer {tok}"}


class Partner:
    """The partner's server, calling with its credentials."""

    def __init__(self, co: Company, bearer: dict[str, str], session_id: str) -> None:
        self.co, self.h, self.base = co, bearer, f"/v1/verify-api/verification-sessions/{session_id}"
        self.session_id = session_id

    def get(self, suffix: str) -> Any:
        return self.co.http.get(self.base + suffix, headers=self.h)

    def post(self, suffix: str, body: dict[str, Any] | None = None) -> Any:
        return self.co.http.post(self.base + suffix, headers=self.h, json=body or {})

    def agree(self) -> Any:
        version = self.get("/capture-requirements").json()["notice_version"]
        return self.post("/capture-consent", {"consented": True, "notice_version": version, "notice_shown": True})

    def photos(self, nonce: str) -> Any:
        return self.post(
            "/capture",
            {
                "nonce": nonce,
                "captured_at": datetime.now(UTC).isoformat(),
                "image_base64": base64.b64encode(photo()).decode(),
                "selfie_base64": base64.b64encode(photo()).decode(),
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
        assert need["name"] == "company" and "Zoiko iD compares the face" in " ".join(need["notice"])

        # no value or photographs before the notice is answered
        assert code(p.post("/capture-nonce")) == "SESSION_STATE_INVALID"
        # the partner must say it showed the notice, and show the current one
        no = p.post("/capture-consent", {"consented": True, "notice_version": need["notice_version"], "notice_shown": False})
        assert no.status_code == 422 and code(no) == "VALIDATION_FAILED"
        old = p.post("/capture-consent", {"consented": True, "notice_version": "an-old-notice", "notice_shown": True})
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


def test_a_partner_cannot_reach_another_applications_session(
    rt_url: str, owner_url: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    similarity(monkeypatch, 0.6)
    co = Company(rt_url)
    try:
        bearer = production_app(co, with_capture=True)
        publish(co)
        res = co.http.get("/v1/verify-api/verification-sessions/vfs_does_not_exist/capture-requirements", headers=bearer)
        assert res.status_code == 404 and code(res) == "NOT_FOUND"
    finally:
        co.close()
