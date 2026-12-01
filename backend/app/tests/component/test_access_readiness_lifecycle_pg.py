"""Findings that close when the problem is fixed and come back when it returns (access_readiness_0003), against PostgreSQL.

A reviewed proposal is final, so a recurrence is a NEW occurrence, never a reopened row. A complete review closes (RESOLVED) what it no longer finds; an incomplete one closes nothing.
The problem used here is an agent identity past its end date, because an agent's expiry can be changed and changed back (a mandate's terms cannot be edited, by design).
"""

from __future__ import annotations

import uuid
from typing import Any

from access_readiness_fixture import World
from fastapi.testclient import TestClient
from test_access_readiness_pg import BASE, body, execute, make_run

AGENTS = {"kind": "agents"}
EXPIRED = "AGENT_IDENTITY_EXPIRED"


def release(http: TestClient, w: World) -> None:
    adm, apr = w.bearer(w.admin), w.bearer(w.approver)
    assert (
        http.post(
            f"{BASE}/agents",
            headers=adm,
            json=body(agent=w.daara, resource_kinds=["agents", "mandates"]),
        ).status_code
        == 201
    )
    assert http.post(f"{BASE}/agents/{w.daara}/dry-runs", headers=adm, json={}).json()["passed"]
    assert http.post(f"{BASE}/agents/{w.daara}/publish-requests", headers=adm).status_code == 201
    assert (
        http.post(f"{BASE}/agents/{w.daara}/publish-requests:approve", headers=apr).json()["status"]
        == "APPROVED"
    )


def proposals(w: World) -> list[Any]:
    return w.owner(
        "SELECT proposal_id, target_ref, finding_code, status, occurrence FROM agent.access_review_proposal WHERE tenant_id = :t ORDER BY created_at, occurrence"
    )


def expired(w: World) -> list[Any]:
    """The proposals about the executing agent's expired identity, oldest first."""
    return [p for p in proposals(w) if p[1] == f"agent:{w.exec_ok}" and p[2] == EXPIRED]


def set_expiry(w: World, expr: str) -> None:
    w.owner(
        f"UPDATE agent.agent_profile SET expires_at = {expr} WHERE agent_principal_id = :a RETURNING agent_principal_id",
        a=uuid.UUID(w.exec_ok),
    )


def test_a_fixed_problem_closes_and_when_it_returns_it_is_a_new_occurrence(
    rt_url: str, owner_url: str
) -> None:
    w = World(rt_url, owner_url).start()
    with TestClient(w.on(), base_url="https://id.zoiko.test") as http:
        release(http, w)
    set_expiry(
        w, "now() - interval '2 days'"
    )  # the executing agent's identity is past its end and was never retired
    first = execute(w, make_run(w, "idem-life-1", AGENTS)["run_id"])
    assert first["summary"]["proposals_resolved"] == 0
    assert [p[3:] for p in expired(w)] == [("OPEN", 1)]

    set_expiry(w, "NULL")  # someone fixed it
    second = execute(w, make_run(w, "idem-life-2", AGENTS)["run_id"])
    assert (
        second["summary"]["proposals_resolved"] == 1 and second["summary"]["proposals_created"] == 0
    )
    assert [p[3:] for p in expired(w)] == [
        ("RESOLVED", 1)
    ]  # closed by the platform, nobody had to dismiss it

    set_expiry(w, "now() - interval '3 days'")  # and it happens again
    third = execute(w, make_run(w, "idem-life-3", AGENTS)["run_id"])
    assert (
        third["summary"]["proposals_reopened"] == 1 and third["summary"]["proposals_created"] == 1
    )
    assert [p[3:] for p in expired(w)] == [
        ("RESOLVED", 1),
        ("OPEN", 2),
    ]  # the first row is untouched; the return is a new proposal


def test_a_dismissed_finding_stays_quiet_then_is_raised_again_after_the_quiet_period(
    rt_url: str, owner_url: str
) -> None:
    w = World(rt_url, owner_url).start()
    with TestClient(w.on(), base_url="https://id.zoiko.test") as http:
        release(http, w)
        set_expiry(w, "now() - interval '2 days'")
        execute(w, make_run(w, "idem-dis-1", AGENTS)["run_id"])
        pid = expired(w)[0][0]
        done = http.post(f"{BASE}/review-proposals/{pid}:dismiss", headers=w.bearer(w.reviewer))
        assert done.status_code == 200 and done.json()["status"] == "DISMISSED", done.text

    quiet = execute(
        w, make_run(w, "idem-dis-2", AGENTS)["run_id"]
    )  # still there, but a person looked and said no action
    assert (
        quiet["summary"]["proposals_created"] == 0 and quiet["summary"]["proposals_reopened"] == 0
    )
    assert [p[3:] for p in expired(w)] == [("DISMISSED", 1)]

    w.owner(
        "UPDATE agent.access_review_proposal SET reviewed_at = now() - interval '91 days' WHERE proposal_id = :p RETURNING proposal_id",
        p=uuid.UUID(str(pid)),
    )
    again = execute(
        w, make_run(w, "idem-dis-3", AGENTS)["run_id"]
    )  # a quarter has passed and it is still true
    assert again["summary"]["proposals_reopened"] == 1
    assert [p[3:] for p in expired(w)] == [("DISMISSED", 1), ("OPEN", 2)]


def test_a_handed_off_finding_is_given_two_weeks_before_it_is_raised_again(
    rt_url: str, owner_url: str
) -> None:
    w = World(rt_url, owner_url).start()
    with TestClient(w.on(), base_url="https://id.zoiko.test") as http:
        release(http, w)
        set_expiry(w, "now() - interval '2 days'")
        execute(w, make_run(w, "idem-hand-1", AGENTS)["run_id"])
        pid = expired(w)[0][0]
        assert http.post(
            f"{BASE}/review-proposals/{pid}:handoff", headers=w.bearer(w.reviewer)
        ).status_code in (200, 201)

    assert (
        execute(w, make_run(w, "idem-hand-2", AGENTS)["run_id"])["summary"]["proposals_reopened"]
        == 0
    )  # the governed workflow has time to act
    w.owner(
        "UPDATE agent.access_review_proposal SET reviewed_at = now() - interval '15 days' WHERE proposal_id = :p RETURNING proposal_id",
        p=uuid.UUID(str(pid)),
    )
    assert (
        execute(w, make_run(w, "idem-hand-3", AGENTS)["run_id"])["summary"]["proposals_reopened"]
        == 1
    )
    assert [p[3:] for p in expired(w)] == [("HANDED_OFF", 1), ("OPEN", 2)]


def test_a_review_that_left_records_unread_closes_nothing(rt_url: str, owner_url: str) -> None:
    w = World(rt_url, owner_url).start()
    with TestClient(w.on(), base_url="https://id.zoiko.test") as http:
        release(http, w)
    set_expiry(w, "now() - interval '2 days'")
    execute(w, make_run(w, "idem-part-1", AGENTS)["run_id"])
    set_expiry(w, "NULL")  # fixed, but the next run cannot see enough to say so
    partial = execute(
        w, make_run(w, "idem-part-2", {"kind": "agents", "max_records": 2})["run_id"]
    )  # 3 live agents, room for 2
    assert partial["summary"]["complete"] is False and partial["summary"]["proposals_resolved"] == 0
    assert all(
        p[3] == "OPEN" for p in proposals(w)
    )  # silence about what it did not read is not an answer
