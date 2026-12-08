"""CR-189: the claim schemas can be listed. Approved ones by market for anyone signed in; the ones waiting for approval only under credential.trust.manage."""

from __future__ import annotations

from conftest import ctx  # noqa: F401
from onboarding_fixture import onboard
from test_idv_auto_route_pg import auto_entry
from test_idv_media_pg import app_for
from test_wf11_pass_eligibility_pg import SCOPE, publish, schema


def test_schema_list_shows_approved_by_market_and_guards_the_waiting_ones(rt_url: str) -> None:
    o = onboard(
        rt_url, extra_actions=["credential.trust.manage"], extra_resources=["pass_claim_schema:*"]
    )
    me = o.bearer(o.owner, scope=SCOPE)
    with app_for(rt_url, o, auto_entry()) as api:
        publish(api, o, schema("gb.list"))
        got = api.get("/v1/pass/claim-schemas?market=gb", headers=me)
        assert got.status_code == 200, got.text
        ids = [s["schema_id"] for s in got.json()["items"]]
        assert "gb.list" in ids
        assert all(
            s["market"].upper() == "GB" and s["status"] == "APPROVED" for s in got.json()["items"]
        )
        assert api.get("/v1/pass/claim-schemas?market=GBR", headers=me).status_code == 422
        waiting = api.get("/v1/pass/claim-schemas?status=PROPOSED", headers=o.bearer(o.owner))
        assert waiting.status_code == 200, waiting.text
