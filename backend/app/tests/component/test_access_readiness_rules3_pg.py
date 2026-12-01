"""daara-rules/3 against PostgreSQL: a run reads every page, says when it left records unread, and reviews agent identities that hold no mandate.

The fixture company has 7 live mandates and 3 live agents: the reviewer, an executing agent whose sponsor is active, and one whose sponsor was disabled. The page size is made tiny
so a few records cross several pages.
"""

from __future__ import annotations

import uuid
from typing import Any

import pytest
from access_readiness_fixture import World
from fastapi.testclient import TestClient
from test_access_readiness_pg import BASE, body, execute, make_run
from zid_platform.modules.access_readiness.application import adapters


def release_with(http: TestClient, w: World, agent: str, **kw: Any) -> None:
    """Create, dry-run, request and approve a setup, with the scope the test needs."""
    adm, apr = w.bearer(w.admin), w.bearer(w.approver)
    assert http.post(f"{BASE}/agents", headers=adm, json=body(agent=agent, **kw)).status_code == 201
    dry = http.post(f"{BASE}/agents/{agent}/dry-runs", headers=adm, json={})
    assert dry.status_code == 200 and dry.json()["passed"], dry.text
    assert http.post(f"{BASE}/agents/{agent}/publish-requests", headers=adm).status_code == 201
    done = http.post(f"{BASE}/agents/{agent}/publish-requests:approve", headers=apr)
    assert done.status_code == 200 and done.json()["status"] == "APPROVED", done.text


def findings_of(w: World, run: dict[str, Any]) -> dict[str, set[str]]:
    rows = w.owner(
        "SELECT target_ref, finding_code FROM agent.access_review_proposal WHERE tenant_id = :t AND run_id = :r",
        r=uuid.UUID(run["run_id"]),
    )
    out: dict[str, set[str]] = {}
    for target, code in rows:
        out.setdefault(target, set()).add(code)
    return out


def test_a_run_over_its_limit_says_so_and_still_reports_what_it_found(
    rt_url: str, owner_url: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(adapters, "PAGE_SIZE", 3)  # 7 mandates are 3 pages
    w = World(rt_url, owner_url).start()
    with TestClient(w.on(), base_url="https://id.zoiko.test") as http:
        release_with(http, w, w.daara, max_records=5)  # fewer than the 7 the company holds
    run = execute(w, make_run(w, "idem-over-limit")["run_id"])
    s = run["summary"]
    assert s["records_read"] == 5, s
    assert s["incomplete"] == ["MORE_MANDATES_THAN_THE_LIMIT"] and s["complete"] is False
    assert run["state"] == "NEEDS_REVIEW" and s["findings"] > 0  # what it did read is still judged


def test_a_run_with_room_reads_every_page_and_is_complete(
    rt_url: str, owner_url: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(adapters, "PAGE_SIZE", 3)
    w = World(rt_url, owner_url).start()
    with TestClient(w.on(), base_url="https://id.zoiko.test") as http:
        release_with(http, w, w.daara, max_records=100)
    run = execute(w, make_run(w, "idem-whole")["run_id"])
    s = run["summary"]
    assert s["records_read"] == 7 and s["incomplete"] == [] and s["complete"] is True, (
        s
    )  # three pages, none missed, none read twice


def test_a_run_reviews_agent_identities_that_hold_no_mandate(
    rt_url: str, owner_url: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(adapters, "PAGE_SIZE", 2)  # 3 agents are 2 pages
    w = World(rt_url, owner_url).start()
    with TestClient(w.on(), base_url="https://id.zoiko.test") as http:
        release_with(http, w, w.daara, resource_kinds=["agents", "mandates"])
    run = execute(w, make_run(w, "idem-agents", {"kind": "all"})["run_id"])
    assert run["summary"]["records_read"] == 7 + 3, run["summary"]
    found = findings_of(w, run)
    orphan, ok, reviewer = f"agent:{w.exec_orphan}", f"agent:{w.exec_ok}", f"agent:{w.daara}"
    assert found[orphan] == {
        "AGENT_SPONSOR_NOT_ACTIVE",
        "AGENT_NOT_PROVEN",
    }  # its sponsor was disabled, and it has no runtime proof
    assert found[ok] == {"AGENT_NOT_PROVEN"}  # sponsor fine, but nothing proves what is running
    assert reviewer not in found  # the reviewer has a live binding and an active sponsor


def test_a_run_may_review_agents_only(rt_url: str, owner_url: str) -> None:
    w = World(rt_url, owner_url).start()
    with TestClient(w.on(), base_url="https://id.zoiko.test") as http:
        release_with(http, w, w.daara, resource_kinds=["agents", "mandates"])
    run = execute(w, make_run(w, "idem-agents-only", {"kind": "agents"})["run_id"])
    assert run["summary"]["records_read"] == 3 and run["state"] == "NEEDS_REVIEW"
    assert all(t.startswith("agent:") for t in findings_of(w, run))  # no mandate was read


def test_the_same_finding_is_not_raised_twice_when_the_run_is_repeated(
    rt_url: str, owner_url: str
) -> None:
    w = World(rt_url, owner_url).start()
    with TestClient(w.on(), base_url="https://id.zoiko.test") as http:
        release_with(http, w, w.daara, resource_kinds=["agents", "mandates"])
    first = execute(w, make_run(w, "idem-first", {"kind": "agents"})["run_id"])
    second = execute(w, make_run(w, "idem-second", {"kind": "agents"})["run_id"])
    assert (
        first["summary"]["proposals_created"] == 3
    )  # sponsor and proof for one agent, proof for the other
    assert (
        second["summary"]["proposals_created"] == 0 and second["summary"]["proposals_existing"] == 3
    )
