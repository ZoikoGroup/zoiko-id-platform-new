"""ZID-CP-WF11 PASS+05 over HTTP on PostgreSQL: only a verified company's registered client can ask, only for registered claims the approved schema
carries, only to a verified-domain origin; the holder sees the verified recipient and exact fields, and an unknown or expired request is a hard
block (05.04; QA-PASS-015, 016, 017)."""

from __future__ import annotations

import uuid
from typing import Any

from conftest import ctx  # noqa: F401
from onboarding_fixture import onboard
from test_idv_auto_route_pg import auto_entry
from test_idv_media_pg import app_for, fake_imaging, rows  # noqa: F401
from test_wf11_pass_eligibility_pg import publish, schema, write


def seed_rp(owner_url: str, tenant: str, owner: str, domain: str, *, kyb: str = "K2") -> None:
    write(owner_url, "INSERT INTO cred.rp_registration (registration_id, tenant_id, client_id, purpose, allowed_attributes, retention_days, status, valid_to) "
          "VALUES (CAST(:i AS uuid), CAST(:t AS uuid), 'partner-app', 'age_eligibility', ARRAY['identity_verified','proofing_grade'], 30, 'ACTIVE', now() + interval '1 day')",
          i=str(uuid.uuid4()), t=tenant)  # fmt: skip
    write(owner_url, "INSERT INTO org.kyb_assessment (assessment_id, tenant_id, version, grade, facts, trigger) VALUES (CAST(:i AS uuid), CAST(:t AS uuid), 1, :g, '{}', 'test')",
          i=str(uuid.uuid4()), t=tenant, g=kyb)  # fmt: skip
    write(owner_url, "INSERT INTO platform.tenant_domain (domain_id, tenant_id, domain, method, challenge_token, status, created_by, expires_at, verified_at) "
          "VALUES (CAST(:i AS uuid), CAST(:t AS uuid), :d, 'DNS_TXT', :tok, 'VERIFIED', CAST(:o AS uuid), now() + interval '1 day', now())",
          i=str(uuid.uuid4()), t=tenant, d=domain, tok="x" * 32, o=owner)  # fmt: skip


def test_only_a_verified_registered_rp_can_ask_and_the_holder_sees_exactly_who_and_what(rt_url: str, owner_url: str) -> None:
    o = onboard(rt_url, extra_actions=["credential.trust.manage"], extra_resources=["pass_claim_schema:*"])
    domain = f"p{uuid.uuid4().hex[:10]}.example"
    rp = o.bearer(o.owner, scope="pass:requests.create", client="partner-app")
    holder = o.bearer(o.second, scope="pass:credentials.read")
    body: dict[str, Any] = {"purpose": "age_eligibility", "schema_id": "gb.pass", "required_claims": ["identity_verified"],
                            "optional_claims": ["proofing_grade"], "return_origin": f"https://app.{domain}/return"}  # fmt: skip
    with app_for(rt_url, o, auto_entry()) as api:
        publish(api, o, schema("gb.pass"))
        ask = lambda h=rp, **k: api.post("/v1/pass/presentation-requests", headers=h, json={**body, **k})
        assert ask().json()["error"]["code"] == "RP_UNTRUSTED"  # QA-PASS-015: no KYB, no registration
        seed_rp(owner_url, o.tenant, o.owner, domain)
        assert ask(o.bearer(o.owner, scope="pass:requests.create", client="other-app")).json()["error"]["code"] == "RP_UNTRUSTED"
        assert ask(purpose="marketing").json()["error"]["code"] == "RP_UNTRUSTED"
        assert ask(optional_claims=["age_over_18"]).json()["error"]["code"] == "CLAIM_NOT_PERMITTED_FOR_PURPOSE"
        assert ask(return_origin="https://evil.example/return").json()["error"]["code"] == "RETURN_ORIGIN_NOT_VERIFIED"  # QA-PASS-016
        assert ask(return_origin=f"http://app.{domain}/return").json()["error"]["code"] == "RETURN_ORIGIN_NOT_VERIFIED"
        assert ask(verified=True).status_code == 422  # no client-stated trust
        assert ask(o.bearer(o.owner, client="partner-app")).status_code == 403

        made = ask()
        assert made.status_code == 201, made.text
        req = made.json()
        view = api.get(f"/v1/pass/presentation-requests/{req['request_id']}", headers=holder).json()
        assert view["blocked"] is False and view["request_digest"] == req["request_digest"]
        assert view["recipient"]["verified_domain"] == domain and view["recipient"]["company_verification"] == "COMPANY_REGISTRY_MATCHED"  # QA-PASS-017
        assert view["fields"] == [{"claim": "identity_verified", "required": True}, {"claim": "proofing_grade", "required": False, "selected": False}]
        assert view["retention_days"] == 30 and view["eligible_credentials"] == []

        unknown = api.get(f"/v1/pass/presentation-requests/{uuid.uuid4()}", headers=holder).json()
        assert unknown == {"blocked": True, "code": "RP_UNTRUSTED", "report": unknown["report"]}
        assert api.get(f"/v1/pass/presentation-requests/{req['request_id']}", headers=o.bearer(o.second)).status_code == 403

    # a request is never altered, and an expired one is blocked
    rows(owner_url, "SELECT 1")
    try:
        write(owner_url, "UPDATE cred.pass_presentation_request SET purpose = 'x' WHERE request_id = CAST(:i AS uuid)", i=req["request_id"])
        raise AssertionError("a request was altered")
    except Exception as e:  # noqa: BLE001
        assert "never changes" in str(e)
    write(owner_url, "ALTER TABLE cred.pass_presentation_request DISABLE TRIGGER pass_presentation_request_guard")
    write(owner_url, "UPDATE cred.pass_presentation_request SET created_at = created_at - interval '1 hour', expires_at = created_at - interval '59 minutes' "
          "WHERE request_id = CAST(:i AS uuid)", i=req["request_id"])  # fmt: skip
    write(owner_url, "ALTER TABLE cred.pass_presentation_request ENABLE TRIGGER pass_presentation_request_guard")
    with app_for(rt_url, o, auto_entry()) as api:
        assert api.get(f"/v1/pass/presentation-requests/{req['request_id']}", headers=holder).json()["code"] == "PRESENTATION_EXPIRED"
