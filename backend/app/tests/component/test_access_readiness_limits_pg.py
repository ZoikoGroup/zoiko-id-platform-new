"""The company's limits on the access readiness agent (access_readiness_0004), against PostgreSQL.

Unset means no limit (behaviour unchanged); a ceiling refuses with BUDGET_POLICY_DENY plus the specific reason, recorded as a DENIED run.
"""

from __future__ import annotations

from typing import Any

import pytest
from access_readiness_fixture import World, runtime
from fastapi.testclient import TestClient
from test_access_readiness_lifecycle_pg import AGENTS, set_expiry
from test_access_readiness_lifecycle_pg import release as release_both
from test_access_readiness_pg import BASE, execute, make_run, release
from zid_platform.modules.commercial.infrastructure import bands

BUDGET = "BUDGET_POLICY_DENY"


def put(http: TestClient, w: World, **limits: Any) -> Any:
    return http.put(f"{BASE}/limits", headers=w.bearer(w.admin), json=limits)


def test_a_company_with_no_limits_is_unchanged(rt_url: str, owner_url: str) -> None:
    w = World(rt_url, owner_url).start()
    with TestClient(w.on(), base_url="https://id.zoiko.test") as http:
        release(http, w, w.daara)
        got = http.get(f"{BASE}/limits", headers=w.bearer(w.admin)).json()
        assert all(v is None for v in got["limits"].values()) and got["revision"] == 0
        assert got["suggested"]["runs_per_day"] == 4
    for i in range(3):
        assert execute(w, make_run(w, f"idem-free-{i}")["run_id"])["state"] != "DENIED"


def test_the_run_past_the_daily_limit_is_a_recorded_denial_with_the_reason(
    rt_url: str, owner_url: str
) -> None:
    w = World(rt_url, owner_url).start()
    with TestClient(w.on(), base_url="https://id.zoiko.test") as http:
        release(http, w, w.daara)
        saved = put(http, w, runs_per_day=2, runs_per_month=10)
        assert saved.status_code == 200 and saved.json()["revision"] == 1, saved.text
    assert execute(w, make_run(w, "idem-lim-1")["run_id"])["state"] != "DENIED"
    assert execute(w, make_run(w, "idem-lim-2")["run_id"])["state"] != "DENIED"
    third = execute(w, make_run(w, "idem-lim-3")["run_id"])
    assert third["state"] == "DENIED"
    assert BUDGET in third["denial_codes"] and "RUNS_PER_DAY_EXCEEDED" in third["denial_codes"]


def test_a_full_review_queue_refuses_a_new_run(rt_url: str, owner_url: str) -> None:
    w = World(rt_url, owner_url).start()
    with TestClient(w.on(), base_url="https://id.zoiko.test") as http:
        release_both(http, w)
        set_expiry(
            w, "now() - interval '2 days'"
        )  # one real finding, so one proposal waits for a person
        first = execute(w, make_run(w, "idem-q-1", AGENTS)["run_id"])
        assert first["state"] == "NEEDS_REVIEW"
        waiting = int(
            w.owner(
                "SELECT count(*) FROM agent.access_review_proposal WHERE tenant_id = :t AND status IN ('OPEN','ASSIGNED')"
            )[0][0]
        )
        assert waiting >= 1
        assert put(http, w, open_proposals=waiting).status_code == 200
    blocked = execute(w, make_run(w, "idem-q-2", AGENTS)["run_id"])
    assert blocked["state"] == "DENIED" and "QUEUE_FULL" in blocked["denial_codes"]


def test_proposals_beyond_the_cap_are_counted_and_the_review_says_it_is_incomplete(
    rt_url: str, owner_url: str
) -> None:
    w = World(rt_url, owner_url).start()
    with TestClient(w.on(), base_url="https://id.zoiko.test") as http:
        release_both(http, w)
        set_expiry(w, "now() - interval '2 days'")
        assert put(http, w, proposals_per_run=1).status_code == 200
    summary = execute(w, make_run(w, "idem-cap-1", AGENTS)["run_id"])["summary"]
    assert summary["proposals_created"] <= 1
    assert summary["proposals_held_back"] == max(summary["findings"] - 1, 0)
    if summary[
        "proposals_held_back"
    ]:  # nothing is dropped silently, and an incomplete review closes nothing
        assert (
            summary["complete"] is False
            and "MORE_FINDINGS_THAN_THE_PROPOSAL_LIMIT" in summary["incomplete"]
        )


def test_the_limits_are_validated_and_a_stale_edit_is_a_conflict(
    rt_url: str, owner_url: str
) -> None:
    w = World(rt_url, owner_url).start()
    with TestClient(w.on(), base_url="https://id.zoiko.test") as http:
        release(http, w, w.daara)
        assert (
            put(http, w, runs_per_day=5, runs_per_month=2).status_code == 422
        )  # a month cannot be below a day
        assert put(http, w, records_per_run=501).status_code == 422
        assert put(http, w, runs_per_day=0).status_code == 422
        assert put(http, w, runs_per_day=3).status_code == 200
        stale = put(http, w, runs_per_day=4, expected_revision=7)
        assert stale.status_code == 409
        assert put(http, w, runs_per_day=4, expected_revision=1).json()["revision"] == 2
        # a person without the manage role cannot change them
        assert http.put(f"{BASE}/limits", headers=w.bearer(w.nobody), json={}).status_code == 403


def test_the_plan_limits_the_agent_only_when_enforcement_is_on_and_never_loosens_the_companys_own(
    rt_url: str, owner_url: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    """DEVELOPER (the plan of a company with no entitlement) allows 1 run a day. In shadow the second run goes ahead; in enforce it is refused with PLAN_LIMIT."""
    w = World(rt_url, owner_url).start()
    with TestClient(w.on(), base_url="https://id.zoiko.test") as http:
        release(http, w, w.daara)
        shown = http.get(f"{BASE}/limits", headers=w.bearer(w.admin)).json()
        assert (
            shown["plan"]["plan_code"] == "DEVELOPER"
            and shown["plan"]["limits"]["runs_per_day"] == 1
        )
        assert (
            shown["plan"]["counts_now"] is False
            and shown["plan"]["status"] == "ENGINEERING_DEFAULT"
        )
    # numbers nobody has confirmed are never enforced, whatever the enforcement mode
    for key in ("idem-plan-u1", "idem-plan-u2"):
        unapproved = execute(w, make_run(w, key)["run_id"], rt=runtime(plan_enforcement="enforce"))
        assert unapproved["state"] != "DENIED"
    # from here on, as if Commercial & Finance had confirmed them
    monkeypatch.setattr(bands, "agent_run_limits_status", lambda: "CONFIRMED")
    w = World(rt_url, owner_url).start()
    with TestClient(w.on(), base_url="https://id.zoiko.test") as http:
        release(http, w, w.daara)
    first = execute(w, make_run(w, "idem-plan-1")["run_id"], rt=runtime(plan_enforcement="enforce"))
    assert first["state"] != "DENIED"
    shadow = execute(w, make_run(w, "idem-plan-2")["run_id"], rt=runtime(plan_enforcement="shadow"))
    assert shadow["state"] != "DENIED"  # shadow: logged, not refused
    blocked = execute(
        w, make_run(w, "idem-plan-3")["run_id"], rt=runtime(plan_enforcement="enforce")
    )
    assert blocked["state"] == "DENIED"
    assert {"BUDGET_POLICY_DENY", "RUNS_PER_DAY_EXCEEDED", "PLAN_LIMIT"} <= set(
        blocked["denial_codes"]
    )
    # the company's own limit that is already stricter refuses without blaming the plan
    with TestClient(w.on(), base_url="https://id.zoiko.test") as http:
        assert put(http, w, runs_per_day=1).status_code == 200
    own = execute(w, make_run(w, "idem-plan-4")["run_id"], rt=runtime(plan_enforcement="enforce"))
    assert own["state"] == "DENIED" and "PLAN_LIMIT" not in own["denial_codes"]
