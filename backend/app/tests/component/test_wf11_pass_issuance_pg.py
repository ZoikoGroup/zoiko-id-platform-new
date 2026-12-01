"""ZID-CP-WF11 PASS+03 over HTTP on PostgreSQL: a one-time pre-authorized offer for the person's own accepted enrollment, redeemed once, in their own
session, with the transaction code and a wallet key proof; signed by the credential keyring; no evidence reference or birth date in the credential
(QA-PASS-005, 006, 007, 010)."""

from __future__ import annotations

import base64
import json
import time
from typing import Any

from conftest import ctx  # noqa: F401
from onboarding_fixture import onboard
from test_idv_auto_route_pg import GOOD, PRINTED, auto_entry, run
from test_idv_media_pg import ISS, READING, app_for, fake_imaging, rows  # noqa: F401
from test_wf11_pass_eligibility_pg import SCOPE, publish, schema, write
from zid_crypto import LocalSigner, sign_jws, verify_jws

ALL = SCOPE + " issuer:offers.create pass:credentials.read"


def proof(api: Any, wallet: LocalSigner) -> str:
    nonce = api.post("/credentials/nonce").json()["c_nonce"]
    return sign_jws(
        wallet,
        {"aud": ISS, "nonce": nonce, "iat": int(time.time())},
        typ="openid4vci-proof+jwt",
        extra_header={"jwk": wallet.public_jwk()},
    )


def accepted(api: Any, me: dict[str, str], case: str) -> str:
    base = {"case_id": case, "schema_id": "gb.pass"}
    digest = api.post("/v1/pass/enrollment-notice", headers=me, json=base).json()["notice_digest"]
    r = api.post(
        "/v1/pass/enrollments",
        headers=me,
        json={**base, "decision": "ACCEPT", "enroll_wallet": True, "notice_digest": digest},
    )
    assert r.status_code == 201, r.text
    return str(r.json()["enrollment_id"])


def test_a_pass_offer_is_redeemed_once_by_its_own_holder_with_a_key_proof(
    rt_url: str, owner_url: str
) -> None:
    o = onboard(
        rt_url, extra_actions=["credential.trust.manage"], extra_resources=["pass_claim_schema:*"]
    )
    me, other = o.bearer(o.owner, scope=ALL), o.bearer(o.second, scope=ALL)
    wallet = LocalSigner("pass-wallet")
    READING["printed"] = dict(PRINTED)
    with app_for(rt_url, o, auto_entry()) as api:
        version = publish(api, o, schema("gb.pass"))
        case, done = run(api, me, GOOD)
        assert done.json()["decision"] == "APPROVED", done.json()
        enrollment = accepted(api, me, case)
        assert (
            api.post(
                "/v1/pass/offers", headers=other, json={"enrollment_id": enrollment}
            ).status_code
            == 404
        )

        offer = api.post("/v1/pass/offers", headers=me, json={"enrollment_id": enrollment}).json()
        grant = offer["credential_offer"]["grants"][
            "urn:ietf:params:oauth:grant-type:pre-authorized_code"
        ]
        assert offer["tx_code"] not in json.dumps(
            offer["credential_offer"]
        )  # never in the offer link
        assert offer["assurance"]["proofing_grade"] == "AUTOMATED_NO_CHIP"
        body = lambda tx, p: {
            "pre-authorized_code": grant["pre-authorized_code"],
            "tx_code": tx,
            "proofs": {"jwt": [p]},
        }
        wrong = "000000" if offer["tx_code"] != "000000" else "111111"

        # QA-PASS-006: another person's session cannot redeem it, even with the right code
        assert (
            api.post(
                "/v1/pass/credential",
                headers=other,
                json=body(offer["tx_code"], proof(api, wallet)),
            ).json()["error_description"]
            == "OFFER_NOT_FOUND"
        )
        assert (
            api.post(
                "/v1/pass/credential", headers=me, json=body(wrong, proof(api, wallet))
            ).json()["error_description"]
            == "TX_CODE_INVALID"
        )
        assert (
            api.post(
                "/v1/pass/credential",
                headers=me,
                json=body(offer["tx_code"], "not-a-proof-jwt-at-all"),
            ).json()["error"]
            == "invalid_proof"
        )

        r = api.post(
            "/v1/pass/credential", headers=me, json=body(offer["tx_code"], proof(api, wallet))
        )
        assert r.status_code == 200, r.text
        sd = r.json()["credentials"][0]["credential"]
        jwt, *disclosures = [p for p in sd.split("~") if p]
        _, claims = verify_jws(
            jwt, keys=api.get("/.well-known/jwt-vc-issuer").json()["jwks"]["keys"], typ="dc+sd-jwt"
        )  # QA-PASS-010
        assert (
            claims["vct"] == f"urn:zoiko-id:pass:gb.pass:{version}"
            and claims["cnf"]["jwk"]["x"] == wallet.public_jwk()["x"]
        )
        opened = [
            json.loads(base64.urlsafe_b64decode(d + "=" * (-len(d) % 4))) for d in disclosures
        ]
        assert sorted(x[1] for x in opened) == ["identity_verified", "proofing_grade"]
        assert case not in sd and "1985" not in str(
            opened
        )  # the evidence reference stays in the record
        rec = rows(owner_url, "SELECT pass_schema_id, pass_evidence_ref, configuration_id FROM cred.credential_record WHERE credential_id = CAST(:c AS uuid)",
                   c=r.json()["credential_id"])  # fmt: skip
        assert (
            rec[0][0] == "gb.pass"
            and rec[0][1].startswith(f"idv_case:{case}")
            and rec[0][2] is None
        )

        # QA-PASS-005: a second redemption mints nothing
        again = api.post(
            "/v1/pass/credential", headers=me, json=body(offer["tx_code"], proof(api, wallet))
        ).json()
        assert again["error_description"] == "ISSUANCE_ALREADY_COMPLETED"
        assert (
            rows(
                owner_url,
                "SELECT count(*) FROM cred.credential_record WHERE pass_schema_id = 'gb.pass' AND tenant_id = CAST(:t AS uuid)",
                t=o.tenant,
            )[0][0]
            == 1
        )

        # PASS-04: the person's own inventory, with separate assurance axes; nobody else sees it
        inv = api.get("/v1/pass/credentials", headers=me).json()["items"]
        assert len(inv) == 1 and inv[0]["status"] == "VALID" and inv[0]["status_as_of"]
        assert inv[0]["assurance"] == {
            "source_proofing_grade": "AUTOMATED_NO_CHIP",
            "key_protection": "UNATTESTED",
        }
        assert "evidence" not in str(inv) and case not in str(inv)
        assert api.get("/v1/pass/credentials", headers=other).json()["items"] == []
        assert (
            api.get("/v1/pass/credentials", headers=o.bearer(o.owner, scope=SCOPE)).status_code
            == 403
        )

        # PASS-04: a wallet key already holding another person's Pass cannot take this one
        write(owner_url, "UPDATE cred.credential_record SET subject_principal_id = CAST(:s AS uuid) WHERE credential_id = CAST(:c AS uuid)",
              s=o.second, c=r.json()["credential_id"])  # fmt: skip
        k = api.post("/v1/pass/offers", headers=me, json={"enrollment_id": enrollment}).json()
        kg0 = k["credential_offer"]["grants"][
            "urn:ietf:params:oauth:grant-type:pre-authorized_code"
        ]["pre-authorized_code"]
        kb = {
            "pre-authorized_code": kg0,
            "tx_code": k["tx_code"],
            "proofs": {"jwt": [proof(api, wallet)]},
        }
        assert (
            api.post("/v1/pass/credential", headers=me, json=kb).json()["error_description"]
            == "KEY_BOUND_TO_ANOTHER_HOLDER"
        )

        # QA-PASS-007: an expired offer; and three wrong codes lock the next one
        late = api.post("/v1/pass/offers", headers=me, json={"enrollment_id": enrollment}).json()
        write(
            owner_url,
            "UPDATE cred.pass_offer SET created_at = created_at - interval '1 hour', expires_at = created_at - interval '59 minutes' WHERE offer_id = CAST(:o AS uuid)",
            o=late["offer_id"],
        )
        lg = late["credential_offer"]["grants"][
            "urn:ietf:params:oauth:grant-type:pre-authorized_code"
        ]["pre-authorized_code"]
        late_body = {
            "pre-authorized_code": lg,
            "tx_code": late["tx_code"],
            "proofs": {"jwt": [proof(api, wallet)]},
        }
        lr = api.post("/v1/pass/credential", headers=me, json=late_body)
        assert lr.json().get("error_description") == "OFFER_EXPIRED", lr.text

        lock = api.post("/v1/pass/offers", headers=me, json={"enrollment_id": enrollment}).json()
        assert (
            rows(
                owner_url,
                "SELECT status FROM cred.pass_offer WHERE offer_id = CAST(:o AS uuid)",
                o=late["offer_id"],
            )[0][0]
            == "SUPERSEDED"
        )
        kg = lock["credential_offer"]["grants"][
            "urn:ietf:params:oauth:grant-type:pre-authorized_code"
        ]["pre-authorized_code"]
        bad = "000000" if lock["tx_code"] != "000000" else "111111"
        codes = [api.post("/v1/pass/credential", headers=me, json={"pre-authorized_code": kg, "tx_code": bad, "proofs": {"jwt": [proof(api, wallet)]}})
                 .json()["error_description"] for _ in range(3)]  # fmt: skip
        assert codes == ["TX_CODE_INVALID", "TX_CODE_INVALID", "OFFER_LOCKED"]
        right = {
            "pre-authorized_code": kg,
            "tx_code": lock["tx_code"],
            "proofs": {"jwt": [proof(api, wallet)]},
        }
        assert (
            api.post("/v1/pass/credential", headers=me, json=right).json()["error_description"]
            == "OFFER_LOCKED"
        )

        # a source revoked after the offer issues nothing
        last = api.post("/v1/pass/offers", headers=me, json={"enrollment_id": enrollment}).json()
        write(
            owner_url,
            "UPDATE verify.idv_case_claim SET status = 'REVOKED', revoked_at = now(), revoke_reason = 'test' WHERE case_id = CAST(:c AS uuid)",
            c=case,
        )
        fg = last["credential_offer"]["grants"][
            "urn:ietf:params:oauth:grant-type:pre-authorized_code"
        ]["pre-authorized_code"]
        out = api.post(
            "/v1/pass/credential",
            headers=me,
            json={
                "pre-authorized_code": fg,
                "tx_code": last["tx_code"],
                "proofs": {"jwt": [proof(api, wallet)]},
            },
        )
        assert out.json()["error_description"] == "ISSUANCE_NOT_ELIGIBLE"
        assert (
            api.post("/v1/pass/offers", headers=me, json={"enrollment_id": enrollment}).json()[
                "error"
            ]["code"]
            == "ISSUANCE_NOT_ELIGIBLE"
        )
