"""ZID-CP-WF11 PASS+07 over HTTP on PostgreSQL: a wallet presentation is accepted only with the approved disclosures, the request's client and nonce,
a fresh key binding, a Zoiko-signed credential of the named schema and VALID status; once. The result keeps the proof apart from the business
decision (05.08; QA-PASS-021, 022, 026, 029, 030, 031, 045)."""

from __future__ import annotations

import asyncio
import base64
import json
import time
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

from conftest import ctx, engine
from onboarding_fixture import onboard
from test_idv_auto_route_pg import auto_entry
from test_idv_media_pg import ISS, app_for, fake_imaging, rows  # noqa: F401
from test_wf11_pass_eligibility_pg import publish, schema, write
from test_wf11_pass_requests_pg import seed_rp
from zid_crypto import LocalSigner, sign_jws
from zid_db import tenant_transaction
from zid_platform.modules.credential.application import issuer as issuing
from zid_platform.modules.credential.domain.credentials import sd_hash, split_presentation


def mint(api: Any, rt_url: str, tenant: str, holder: str, wallet: LocalSigner) -> dict[str, Any]:
    settings = issuing.IssuerSettings(ISS, api.app.state.keyrings.credential)

    async def run() -> dict[str, Any]:
        async with engine(rt_url) as eng, tenant_transaction(eng, ctx(tenant)) as c:
            now = datetime.now(UTC)
            return await issuing.mint(c, settings, tenant_id=tenant, subject_principal_id=holder, credential_type="urn:zoiko-id:pass:gb.pass:1",
                                      configuration_id=None, holder=wallet.public_jwk(), values={"identity_verified": True, "proofing_grade": "AUTOMATED_NO_CHIP"},
                                      names=("identity_verified", "proofing_grade"), transaction=f"test:{uuid.uuid4()}", expires_at=now + timedelta(days=30), now=now,
                                      record={"pass_schema_id": "gb.pass", "pass_schema_version": 1, "pass_evidence_ref": "idv_case:x:v1:claim:y",
                                              "pass_proofing_grade": "AUTOMATED_NO_CHIP", "key_protection": "UNATTESTED"})  # fmt: skip

    return asyncio.run(run())


def name_of(d: str) -> str:
    return str(json.loads(base64.urlsafe_b64decode(d + "=" * (-len(d) % 4)))[1])


def present(
    sd: str, keep: list[str], wallet: LocalSigner, *, aud: str, nonce: str, iat: int | None = None
) -> str:
    parts = split_presentation(sd)
    body = (
        parts.issuer_jwt + "~" + "".join(d + "~" for d in parts.disclosures if name_of(d) in keep)
    )
    kb = sign_jws(
        wallet,
        {"aud": aud, "nonce": nonce, "iat": iat or int(time.time()), "sd_hash": sd_hash(body)},
        typ="kb+jwt",
    )
    return body + kb


def test_a_presentation_is_accepted_once_only_as_approved_and_never_as_customer_acceptance(
    rt_url: str, owner_url: str
) -> None:
    o = onboard(
        rt_url, extra_actions=["credential.trust.manage"], extra_resources=["pass_claim_schema:*"]
    )
    domain = f"p{uuid.uuid4().hex[:10]}.example"
    rp = o.bearer(o.owner, scope="pass:requests.create pass:verify", client="partner-app")
    me = o.bearer(o.second, scope="pass:credentials.read pass:present")
    wallet, thief = LocalSigner("pass-wallet"), LocalSigner("other-wallet")
    body = {"purpose": "age_eligibility", "schema_id": "gb.pass", "required_claims": ["identity_verified"], "optional_claims": ["proofing_grade"],
            "return_origin": f"https://app.{domain}/return"}  # fmt: skip
    with app_for(rt_url, o, auto_entry()) as api:
        publish(api, o, schema("gb.pass"))
        seed_rp(owner_url, o.tenant, o.owner, domain)
        cred = mint(api, rt_url, o.tenant, o.second, wallet)
        sd = cred["credentials"][0]["credential"]
        req = api.post("/v1/pass/presentation-requests", headers=rp, json=body).json()
        rid = req["request_id"]
        nonce = json.loads(base64.urlsafe_b64decode(req["request"].split(".")[1] + "=="))["nonce"]
        post = lambda vp, state=rid: api.post(
            f"/v1/pass/presentations/{rid}", headers=me, json={"vp_token": vp, "state": state}
        ).json()
        good = present(sd, ["identity_verified"], wallet, aud="partner-app", nonce=nonce)
        assert post(good)["code"] == "CONSENT_MISSING"  # QA-PASS-045: no approval yet

        ok = api.post(f"/v1/pass/presentation-requests/{rid}/decision", headers=me,
                      json={"request_digest": req["request_digest"], "decision": "APPROVE", "credential_id": cred["credential_id"]})  # fmt: skip
        assert ok.status_code == 201, ok.text
        assert (
            post(
                present(
                    sd,
                    ["identity_verified", "proofing_grade"],
                    wallet,
                    aud="partner-app",
                    nonce=nonce,
                )
            )["code"]
            == "CLAIMS_EXCEED_APPROVAL"
        )
        assert (
            post(present(sd, ["identity_verified"], wallet, aud="other-app", nonce=nonce))["code"]
            == "WRONG_CLIENT"
        )  # QA-PASS-022
        assert (
            post(present(sd, ["identity_verified"], wallet, aud="partner-app", nonce="n" * 32))[
                "code"
            ]
            == "PRESENTATION_REPLAY"
        )  # QA-PASS-021
        assert (
            post(present(sd, ["identity_verified"], thief, aud="partner-app", nonce=nonce))["code"]
            == "HOLDER_BINDING_INVALID"
        )  # QA-PASS-029
        assert (
            post(
                present(
                    sd,
                    ["identity_verified"],
                    wallet,
                    aud="partner-app",
                    nonce=nonce,
                    iat=int(time.time()) - 3600,
                )
            )["code"]
            == "HOLDER_BINDING_STALE"
        )
        j = good.split("~")[0].split(".")
        forged = (
            ".".join([j[0], j[1][:-4] + ("AAAA" if j[1][-4:] != "AAAA" else "BBBB"), j[2]])
            + good[len(good.split("~")[0]) :]
        )
        assert post(forged)["code"] == "ISSUER_UNTRUSTED"  # QA-PASS-026
        foreign = LocalSigner("someone-else")
        payload = json.loads(base64.urlsafe_b64decode(j[1] + "=" * (-len(j[1]) % 4)))
        alien = sign_jws(foreign, payload, typ="dc+sd-jwt") + good[len(good.split("~")[0]) :]
        assert (
            post(alien)["code"] == "ISSUER_UNTRUSTED"
        )  # QA-PASS-027: valid signature, unregistered issuer
        assert post(good, state="x" * 12)["code"] == "RP_UNTRUSTED"

        done = post(good)
        assert done["accepted"] is True and done["return_origin"] == f"https://app.{domain}", done
        assert post(good)["code"] == "PRESENTATION_REPLAY"  # once
        res = api.get(f"/v1/pass/presentations/{rid}/result", headers=rp).json()
        assert res["claims"] == {"identity_verified": True} and res["source_assurance"] == {
            "proofing_grade": "NOT_DISCLOSED"
        }
        assert res["cryptographic_validity"] == "VALID" and res["credential_status"] == "VALID"
        assert res["business_decision"] == "PENDING_RELYING_PARTY"  # QA-PASS-030
        assert (
            api.get(
                f"/v1/pass/presentations/{rid}/result",
                headers=o.bearer(o.owner, scope="pass:verify", client="other-app"),
            ).status_code
            == 404
        )

        # QA-PASS-031: a revoked credential is refused on a fresh request
        write(
            owner_url,
            "UPDATE cred.credential_record SET status = 'REVOKED' WHERE credential_id = CAST(:c AS uuid)",
            c=cred["credential_id"],
        )
        req2 = api.post("/v1/pass/presentation-requests", headers=rp, json=body).json()
        n2 = json.loads(base64.urlsafe_b64decode(req2["request"].split(".")[1] + "=="))["nonce"]
        write(
            owner_url,
            "UPDATE cred.credential_record SET status = 'VALID' WHERE credential_id = CAST(:c AS uuid)",
            c=cred["credential_id"],
        )
        assert api.post(f"/v1/pass/presentation-requests/{req2['request_id']}/decision", headers=me,
                        json={"request_digest": req2["request_digest"], "decision": "APPROVE", "credential_id": cred["credential_id"]}).status_code == 201  # fmt: skip
        write(
            owner_url,
            "UPDATE cred.credential_record SET status = 'REVOKED' WHERE credential_id = CAST(:c AS uuid)",
            c=cred["credential_id"],
        )
        vp2 = present(sd, ["identity_verified"], wallet, aud="partner-app", nonce=n2)
        r2 = api.post(
            f"/v1/pass/presentations/{req2['request_id']}",
            headers=me,
            json={"vp_token": vp2, "state": req2["request_id"]},
        ).json()
        assert r2["code"] == "CREDENTIAL_REVOKED"
        assert (
            rows(
                owner_url,
                "SELECT count(*) FROM cred.pass_presentation_result WHERE request_id = CAST(:i AS uuid)",
                i=req2["request_id"],
            )[0][0]
            == 0
        )
