"""ZID-CP-WF11 PASS+01 over HTTP on PostgreSQL: a claim schema is approved by a second person, and only a final, approved, unexpired proofing
case whose own assertions cite each claim can produce a Pass offer (QA-PASS-001..004, 009)."""

from __future__ import annotations

import asyncio
from typing import Any

import pytest
from conftest import (
    ctx,  # noqa: F401
    engine,
)
from onboarding_fixture import onboard
from sqlalchemy import text
from test_idv_auto_route_pg import GOOD, PRINTED, auto_entry, run
from test_idv_media_pg import READING, app_for, fake_imaging, rows  # noqa: F401


def write(url: str, sql: str, **p: Any) -> None:
    async def run() -> None:
        async with engine(url) as eng, eng.begin() as c:
            await c.execute(text(sql), p)

    asyncio.run(run())


SCOPE = "verification:execute verification:read issuer:offers.read"


def schema(schema_id: str, **over: Any) -> dict[str, Any]:
    return {"schema_id": schema_id, "market": "GB", "min_grade": "AUTOMATED_NO_CHIP", "allowed_formats": ["SD_JWT_VC"], "max_source_age_days": 365,
            "claims": [{"claim": "identity_verified", "required_assertions": ["DOCUMENT_OPTICALLY_AUTHENTIC"]},
                       {"claim": "age_over_18", "required_assertions": ["CHIP_DATA_ISSUER_SIGNED"]}], **over}  # fmt: skip


def publish(api: Any, o: Any, body: dict[str, Any]) -> int:
    """Propose and approve a claim schema; returns the version it was given (a schema id is shared by every test in the database, so the version is not always 1)."""
    a, b = o.bearer(o.owner), o.bearer(o.second)
    v = api.post("/v1/pass/claim-schemas", headers=a, json=body)
    assert v.status_code == 201, v.text
    url = f"/v1/pass/claim-schemas/{body['schema_id']}/versions/{v.json()['version']}/approve"
    assert (
        api.post(url, headers=a).json()["error"]["code"] == "SECOND_APPROVER_REQUIRED"
    )  # the proposer cannot approve
    assert api.post(url, headers=b).status_code == 200
    return int(v.json()["version"])


def test_pass_eligibility_reads_the_final_decision_and_offers_only_cited_claims(
    rt_url: str, owner_url: str
) -> None:
    o = onboard(
        rt_url, extra_actions=["credential.trust.manage"], extra_resources=["pass_claim_schema:*"]
    )
    me = o.bearer(o.owner, scope=SCOPE)
    READING["printed"] = dict(PRINTED)
    with app_for(rt_url, o, auto_entry()) as api:
        # a schema that is still a draft offers nothing
        assert (
            api.post(
                "/v1/pass/claim-schemas", headers=o.bearer(o.owner), json=schema("gb.basic")
            ).status_code
            == 201
        )
        case, done = run(api, me, GOOD)
        assert done.json()["decision"] == "APPROVED", done.json()
        ask = lambda sid, **k: api.post(
            "/v1/pass/eligibility", headers=me, json={"case_id": case, "schema_id": sid, **k}
        ).json()
        assert ask("gb.basic")["reasons"] == ["SCHEMA_NOT_APPROVED"]

        # an age claim must rest on an issuer-signed birth date (05.06)
        bad = schema(
            "gb.age",
            claims=[
                {"claim": "age_over_18", "required_assertions": ["DOCUMENT_OPTICALLY_AUTHENTIC"]}
            ],
        )
        assert (
            api.post("/v1/pass/claim-schemas", headers=o.bearer(o.owner), json=bad).json()["error"][
                "code"
            ]
            == "AGE_CLAIM_NEEDS_TRUSTED_BIRTH_DATE"
        )

        publish(api, o, schema("gb.pass"))
        ok = ask("gb.pass")
        assert ok["eligible"] is True, ok  # QA-PASS-001
        assert [c["claim"] for c in ok["claims"]] == ["identity_verified"]
        assert ok["omitted_claims"] == [
            "age_over_18"
        ]  # no chip-signed birth date: never offered (QA-PASS-009)
        assert ok["claims"][0]["evidence_ref"].startswith(f"idv_case:{case}:v")
        assert "1985" not in str(ok) and "Mueller" not in str(ok)
        assert ask("gb.pass", format="MSO_MDOC")["reasons"] == ["FORMAT_NOT_SUPPORTED"]

        publish(api, o, schema("de.pass", market="DE"))
        assert ask("de.pass")["reasons"] == ["MARKET_NOT_SUPPORTED"]  # QA-PASS-003
        publish(api, o, schema("gb.chip", min_grade="CHIP_VERIFIED"))
        assert ask("gb.chip")["reasons"] == ["ASSURANCE_BELOW_FLOOR"]  # QA-PASS-004
        publish(
            api,
            o,
            schema(
                "gb.only_age",
                claims=[
                    {"claim": "age_over_18", "required_assertions": ["CHIP_DATA_ISSUER_SIGNED"]}
                ],
            ),
        )
        assert ask("gb.only_age")["reasons"] == ["NO_SUPPORTED_CLAIM"]

        # another person, even in the same tenant, cannot ask about this case
        other = api.post(
            "/v1/pass/eligibility",
            headers=o.bearer(o.second, scope=SCOPE),
            json={"case_id": case, "schema_id": "gb.pass"},
        )
        assert other.status_code == 404
        assert (
            api.post(
                "/v1/pass/eligibility",
                headers=o.bearer(o.owner),
                json={"case_id": case, "schema_id": "gb.pass"},
            ).status_code
            == 403
        )
        assert (
            api.post(
                "/v1/pass/eligibility",
                headers=me,
                json={"case_id": case, "schema_id": "gb.pass", "verified": True},
            ).status_code
            == 422
        )

    # a revoked or expired source claim stops the offer
    write(
        owner_url,
        "UPDATE verify.idv_case_claim SET status = 'REVOKED', revoked_at = now(), revoke_reason = 'test' WHERE case_id = CAST(:c AS uuid)",
        c=case,
    )
    with app_for(rt_url, o, auto_entry()) as api:
        r = api.post(
            "/v1/pass/eligibility", headers=me, json={"case_id": case, "schema_id": "gb.pass"}
        ).json()
        assert r["eligible"] is False and "SOURCE_CLAIM_NOT_VALID" in r["reasons"]


def test_a_case_waiting_for_a_reviewer_never_produces_an_offer() -> None:
    """QA-PASS-002, on the pure rule: REVIEW_REQUIRED is not final, whatever else holds."""
    from datetime import UTC, datetime

    from zid_platform.modules.verification.domain import pass_eligibility as pe

    now = datetime.now(UTC)
    s = pe.ClaimSchema(
        "x",
        1,
        "GB",
        (pe.ClaimRule("identity_verified", ("DOCUMENT_OPTICALLY_AUTHENTIC",)),),
        "AUTOMATED_NO_CHIP",
        ("SD_JWT_VC",),
        30,
        "APPROVED",
    )
    src = pe.Source("c", "GB", "REVIEW_REQUIRED", 2, "p1", (), False, None, None, None, None, None)
    r = pe.evaluate(src, s, "SD_JWT_VC", now)
    assert not r.eligible and r.reasons[0] == "SOURCE_REVIEW_PENDING" and not r.claims


@pytest.mark.parametrize("claim", ["date_of_birth"])
def test_a_birth_date_is_never_a_pass_claim(claim: str) -> None:
    from zid_platform.modules.verification.domain import pass_eligibility as pe

    with pytest.raises(pe.PassSchemaError):
        pe.parse_schema(
            schema(
                "x", claims=[{"claim": claim, "required_assertions": ["CHIP_DATA_ISSUER_SIGNED"]}]
            )
        )
