"""ZID-CP-WF11 PASS+02 over HTTP on PostgreSQL: enrollment is an explicit, unbundled choice on an exact notice; declining leaves the proofing result
unchanged (05.01; QA-PASS-008) and an ineligible case gets the non-wallet route instead of a notice."""

from __future__ import annotations

from conftest import ctx  # noqa: F401
from onboarding_fixture import onboard
from test_idv_auto_route_pg import GOOD, PRINTED, auto_entry, run
from test_idv_media_pg import READING, app_for, fake_imaging, rows  # noqa: F401
from test_wf11_pass_eligibility_pg import SCOPE, publish, schema


def test_enrollment_is_an_explicit_choice_on_the_exact_notice_and_declining_changes_nothing(
    rt_url: str, owner_url: str
) -> None:
    o = onboard(
        rt_url, extra_actions=["credential.trust.manage"], extra_resources=["pass_claim_schema:*"]
    )
    me = o.bearer(o.owner, scope=SCOPE)
    READING["printed"] = dict(PRINTED)
    with app_for(rt_url, o, auto_entry()) as api:
        publish(api, o, schema("gb.pass"))
        publish(api, o, schema("de.pass", market="DE"))
        case, done = run(api, me, GOOD)
        assert done.json()["decision"] == "APPROVED", done.json()
        before = rows(
            owner_url,
            "SELECT decision, version FROM verify.idv_case WHERE case_id = CAST(:c AS uuid)",
            c=case,
        )
        base = {"case_id": case, "schema_id": "gb.pass"}

        n = api.post(
            "/v1/pass/enrollment-notice", headers=me, json={**base, "locale": "fr-FR"}
        ).json()
        assert n["eligible"] is True and n["locale"] == "en"
        assert (
            n["notice"]["claims"] == ["identity_verified"]
            and n["notice"]["optional"]
            and n["notice"]["fallback"]["route"] == "NON_WALLET_VERIFICATION"
        )
        for key in ("issuer", "wallet", "purpose", "custody", "retention", "transfer"):
            assert n["notice"][key], key
        digest = n["notice_digest"]

        # ineligible: no notice, but the non-wallet route
        x = api.post(
            "/v1/pass/enrollment-notice", headers=me, json={**base, "schema_id": "de.pass"}
        ).json()
        assert (
            x["notice"] is None
            and x["code"] == "ISSUANCE_NOT_ELIGIBLE"
            and x["fallback"]["route"] == "NON_WALLET_VERIFICATION"
        )

        enroll = lambda **k: api.post(
            "/v1/pass/enrollments", headers=me, json={**base, "notice_digest": digest, **k}
        )
        assert (
            enroll(decision="ACCEPT").json()["error"]["code"] == "EXPLICIT_CHOICE_REQUIRED"
        )  # never pre-selected
        assert (
            enroll(decision="ACCEPT", enroll_wallet=True, notice_digest="0" * 64).json()["error"][
                "code"
            ]
            == "NOTICE_CHANGED"
        )
        assert (
            enroll(decision="ACCEPT", enroll_wallet=True, marketing_opt_in=True).status_code == 422
        )  # never bundled
        assert (
            enroll(decision="ACCEPT", enroll_wallet=True, biometric_consent=True).status_code == 422
        )

        d = enroll(decision="DECLINE")
        assert d.status_code == 201 and d.json()["decision"] == "DECLINED"
        assert (
            rows(
                owner_url,
                "SELECT decision, version FROM verify.idv_case WHERE case_id = CAST(:c AS uuid)",
                c=case,
            )
            == before
        )  # QA-PASS-008
        assert (
            rows(
                owner_url,
                "SELECT status FROM verify.idv_case_claim WHERE case_id = CAST(:c AS uuid)",
                c=case,
            )[0][0]
            == "VALID"
        )

        a = enroll(decision="ACCEPT", enroll_wallet=True)
        assert a.status_code == 201, a.text
        e = a.json()
        assert (
            e["decision"] == "ACCEPTED"
            and e["notice_digest"] == digest
            and e["claims"] == ["identity_verified"]
        )
        assert (
            api.get(
                f"/v1/pass/enrollments/{e['enrollment_id']}",
                headers=o.bearer(o.second, scope=SCOPE),
            ).status_code
            == 404
        )
        assert (
            api.post(
                "/v1/pass/enrollment-notice", headers=o.bearer(o.second, scope=SCOPE), json=base
            ).status_code
            == 404
        )

        w = api.post(f"/v1/pass/enrollments/{e['enrollment_id']}:withdraw", headers=me)
        assert w.status_code == 200 and w.json()["withdrawn_at"]
        assert (
            api.post(f"/v1/pass/enrollments/{e['enrollment_id']}:withdraw", headers=me).json()[
                "error"
            ]["code"]
            == "NOT_WITHDRAWABLE"
        )
        assert (
            api.post(
                f"/v1/pass/enrollments/{d.json()['enrollment_id']}:withdraw", headers=me
            ).status_code
            == 409
        )
