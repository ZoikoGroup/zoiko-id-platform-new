"""CR-214 step C6: a company asks for an app to be approved, and Zoiko staff approve, reject, suspend and reinstate it."""

from __future__ import annotations

import asyncio
from datetime import UTC, datetime
from typing import Any

from conftest import ctx, engine
from fastapi.testclient import TestClient
from onboarding_fixture import AUD, ISS, onboard
from operator_fixture import activate_grant, operators, uid
from sqlalchemy import text
from zid_db import tenant_transaction
from zid_platform.main import create_app
from zid_platform.modules.operator_access.domain.model import OperatorRole
from zid_platform.modules.session.ports import approval_submit
from zid_platform.settings import Settings

CB = "https://acme.example/cb"
REASON = "Reported by the company as compromised"
EVIDENCE = {
    "contract_reference": "CTR-1",
    "contract_signed_date": "2026-12-15",
    "privacy_notice_url": "https://acme.example/privacy",
    "dpa_signed": True,
    "dpa_reference": "DPA-1",
    "incident_contact_email": "incidents@acme.example",
    "incident_contact_phone": "+442079460000",
    "security_contact_email": "security@acme.example",
    "domain_proof": {"method": "MANUAL", "reference": "DOM-1"},
}


def _decisions(owner_url: str) -> int:
    async def read() -> int:
        async with engine(owner_url) as eng, eng.connect() as c:
            return int(
                (
                    await c.execute(
                        text(
                            "SELECT count(*) FROM evidence.audit_record "
                            "WHERE event_type = 'sso.app.decided' AND outcome = 'SUCCESS'"
                        )
                    )
                ).scalar_one()
            )

    return asyncio.run(read())


def test_approval_and_suspension(rt_url: str, owner_url: str) -> None:
    company, other = onboard(rt_url), onboard(rt_url)
    reviewer, approver = uid(), uid()
    staff = operators(
        rt_url, {reviewer: {OperatorRole.REQUESTER}, approver: {OperatorRole.APPROVER}}
    )
    staff.ring = other.ring = company.ring  # one issuer for the whole cell
    app = create_app(
        Settings(
            database_url=rt_url,
            token_issuer=ISS,
            token_audience=AUD,
            public_base_url=AUD,
            environment="test",
            cell_id="uk-1",
            operator_tenant_id=staff.tenant,
            operator_client_ids=(staff.client,),
        ),
        keyring=company.ring,
    )
    mine = company.bearer(company.owner)

    with TestClient(app) as api:

        def register(name: str) -> str:
            r = api.post(
                "/v1/integration/oauth-clients",
                json={"name": name, "client_type": "PUBLIC", "redirect_uris": [CB]},
                headers=mine,
            )
            assert r.status_code == 201, r.text
            return str(r.json()["client_id"])

        first, second = register("Acme Payroll"), register("Acme Travel")
        approval = f"/v1/integration/oauth-clients/{first}/approval"

        def staff_do(client_id: str, action: str, **body: Any) -> Any:
            return api.post(
                f"/v1/sso/apps/{client_id}:{action}", json=body, headers=staff.bearer(reviewer)
            )

        def code(r: Any) -> tuple[int, str]:
            return r.status_code, r.json()["error"]["code"]

        # no permission yet
        assert code(staff_do(first, "suspend", reason=REASON)) == (
            403,
            "OPERATOR_CAPABILITY_REQUIRED",
        )
        activate_grant(
            api,
            staff,
            reviewer,
            (approver,),
            capability="sso.app.review",
            resource_scope="regulatory:*",
        )

        # a company submits; what is missing is refused
        assert api.get(approval, headers=mine).json()["approval_status"] == "NOT_SUBMITTED"
        bad = {**EVIDENCE, "dpa_reference": None}
        assert api.post(approval, json=bad, headers=mine).status_code == 422
        r = api.post(approval, json=EVIDENCE, headers=mine)
        assert r.status_code == 201, r.text
        assert r.json()["approval_status"] == "SUBMITTED"
        assert code(api.post(approval, json=EVIDENCE, headers=mine)) == (
            409,
            "APPROVAL_NOT_SUBMITTABLE",
        )
        listed = api.get("/v1/integration/oauth-clients", headers=mine).json()["items"]
        assert {c["client_id"]: c["approval_status"] for c in listed}[first] == "SUBMITTED"

        # another company sees nothing of it
        theirs = other.bearer(other.owner)
        assert code(api.get(approval, headers=theirs)) == (404, "OAUTH_CLIENT_NOT_FOUND")
        assert api.post(approval, json=EVIDENCE, headers=theirs).status_code == 404

        # staff see it waiting, reject it with a reason, then approve the second submission
        queued = api.get("/v1/sso/apps/queue", headers=staff.bearer(reviewer)).json()["items"]
        assert first in [i["client_id"] for i in queued]
        seen = api.get(f"/v1/sso/apps/{first}", headers=staff.bearer(reviewer)).json()
        assert seen["evidence"]["contract_reference"] == "CTR-1"
        assert staff_do(first, "reject").status_code == 422  # no reason
        r = staff_do(first, "reject", reason="The privacy notice does not open")
        assert r.status_code == 200 and r.json()["approval_status"] == "REJECTED", r.text
        told = api.get(approval, headers=mine).json()
        assert told["review"]["reason"] == "The privacy notice does not open"
        assert told["review"]["reviewer"] is None
        assert api.post(approval, json=EVIDENCE, headers=mine).status_code == 201
        r = staff_do(first, "approve")
        assert r.status_code == 200 and r.json()["approval_status"] == "APPROVED", r.text
        assert code(staff_do(first, "approve")) == (409, "APPROVAL_NOT_SUBMITTED")

        # the person who submitted never reviews
        async def submit_as_reviewer() -> None:
            async with engine(rt_url) as eng, tenant_transaction(eng, ctx(company.tenant)) as c:
                await approval_submit(
                    c,
                    tenant_id=company.tenant,
                    client_id=second,
                    evidence=EVIDENCE,
                    actor=reviewer,
                    now=datetime.now(UTC),
                )

        asyncio.run(submit_as_reviewer())
        assert code(staff_do(second, "approve")) == (403, "REVIEWER_IS_SUBMITTER")

        # our own apps cannot be touched
        assert code(staff_do(staff.client, "suspend", reason=REASON)) == (404, "APP_NOT_FOUND")

        # suspension stops the app everywhere, at once
        token = company.bearer(company.owner, scope="openid", client=first)
        refresh = {"grant_type": "refresh_token", "client_id": first, "refresh_token": "x"}
        assert api.get("/oauth2/userinfo", headers=token).status_code == 200
        usable = api.post("/oauth2/token", data=refresh).json()["error"]

        def authorize() -> tuple[int, str]:
            r = api.get(
                "/oauth2/authorize",
                params={
                    "client_id": first,
                    "redirect_uri": CB,
                    "response_type": "code",
                    "scope": "openid",
                    "code_challenge": "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
                    "code_challenge_method": "S256",
                },
                follow_redirects=False,
            )
            return r.status_code, r.headers.get("location", r.text)

        allowed = authorize()
        assert allowed[0] < 400, allowed
        before = _decisions(owner_url)
        r = staff_do(first, "suspend", reason=REASON)
        assert r.status_code == 200 and r.json()["application_status"] == "SUSPENDED", r.text
        assert api.get(approval, headers=mine).json()["suspension"]["reason"] == REASON
        r = api.get("/oauth2/userinfo", headers=token)
        assert r.status_code == 401
        assert r.headers["WWW-Authenticate"].startswith('Bearer realm="zoiko-id"')
        assert api.post("/oauth2/token", data=refresh).json()["error"] != usable
        refused = authorize()
        assert refused[0] >= 400, refused
        assert code(staff_do(first, "suspend", reason=REASON)) == (409, "APP_NOT_ACTIVE")

        # reinstated, then suspended again: each decision has its own audit record
        assert staff_do(first, "reinstate").json()["application_status"] == "ACTIVE"
        assert api.get("/oauth2/userinfo", headers=token).status_code == 200
        assert staff_do(first, "suspend", reason=REASON).status_code == 200
        assert _decisions(owner_url) == before + 3

        # an app never submitted can be suspended; a retired one never comes back
        assert staff_do(second, "suspend", reason=REASON).status_code == 200
        assert staff_do(second, "reinstate").status_code == 200
        r = api.post(f"/v1/integration/oauth-clients/{second}:retire", headers=mine)
        assert r.status_code == 200, r.text
        assert code(staff_do(second, "reinstate")) == (409, "APP_NOT_SUSPENDED")
        assert code(staff_do(second, "suspend", reason=REASON)) == (409, "APP_NOT_ACTIVE")
