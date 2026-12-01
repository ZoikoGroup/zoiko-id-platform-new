"""A separate runner for the access readiness agent (access_readiness_0007), against PostgreSQL.

The runner is the attested agent identity itself, calling the cell over its API with no database access. The cell recomputes what the runner says it found from exactly what it served.
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

from access_readiness_fixture import REGION, World, runtime
from fastapi.testclient import TestClient
from test_access_readiness_lifecycle_pg import release, set_expiry
from test_access_readiness_pg import BASE, make_run
from zid_platform.access_readiness_runner.client import CellClient
from zid_platform.access_readiness_runner.loop import run_once
from zid_platform.modules.access_readiness.application import runner
from zid_platform.modules.access_readiness.application import runs as runs_service

EXPIRED = "AGENT_IDENTITY_EXPIRED"


def service_app(w: World, **extra: Any) -> Any:
    return w.app(
        access_readiness_enabled=True,
        access_readiness_regions=(REGION,),
        access_readiness_runner="service",
        **extra,
    )


def agent_token(w: World) -> dict[str, str]:
    if w.daara not in w.sessions:
        w.sessions[w.daara] = w.run(w._session(w.daara))
    return w.bearer(w.daara)


def cell_client(http: TestClient, w: World) -> CellClient:
    return CellClient(http, lambda: agent_token(w)["Authorization"].removeprefix("Bearer "))


def state_of(w: World, run_id: str) -> tuple[Any, ...]:
    return w.owner(
        "SELECT state, attempt, claimed_by, denial_codes FROM agent.access_review_run WHERE run_id = :r",
        r=uuid.UUID(run_id),
    )[0]


def proposals(w: World) -> int:
    return int(
        w.owner("SELECT count(*) FROM agent.access_review_proposal WHERE tenant_id = :t")[0][0]
    )


def with_a_finding(w: World, http: TestClient) -> None:
    release(http, w)
    set_expiry(
        w, "now() - interval '2 days'"
    )  # the executing agent's identity is past its end: one real finding


def test_a_runner_claims_reads_and_the_cell_writes_the_proposals(
    rt_url: str, owner_url: str
) -> None:
    w = World(rt_url, owner_url).start()
    with TestClient(service_app(w), base_url="https://id.zoiko.test") as http:
        with_a_finding(w, http)
        queued = make_run(w, "idem-runner-1", {})
        client = cell_client(http, w)
        done = run_once(client, reviewer_ref=w.daara)
        assert done["did"] == "ran" and done["outcome"]["accepted"] is True, done
        final = done["outcome"]["run"]
        assert final["run_id"] == queued["run_id"] and final["state"] == "NEEDS_REVIEW"
        assert final["summary"]["proposals_created"] >= 1
        assert state_of(w, queued["run_id"])[2] is None  # the claim is released when the run ends
        # the cell wrote the proposals itself; the evidence names the claim and every read had a grant
        kinds = [
            r[0]
            for r in w.owner(
                "SELECT event_type FROM agent.access_review_evidence WHERE tenant_id = :t AND run_id = :r ORDER BY seq",
                r=uuid.UUID(queued["run_id"]),
            )
        ]
        assert "runner_claimed" in kinds and "read_grants" in kinds and "run_needs_review" in kinds
        assert proposals(w) >= 1
        assert run_once(client, reviewer_ref=w.daara)["did"] == "nothing"  # nothing else is waiting


def test_in_service_mode_the_worker_leaves_the_queue_to_the_runner(
    rt_url: str, owner_url: str
) -> None:
    w = World(rt_url, owner_url).start()
    with TestClient(service_app(w), base_url="https://id.zoiko.test") as http:
        release(http, w)
    queued = make_run(w, "idem-runner-2", {})

    async def drain(c: Any) -> dict[str, Any]:
        return await runs_service.drain_queued(c, runtime(runner_mode="service"))

    assert w.db(drain) == {"enabled": True, "runner": "service"}
    assert state_of(w, queued["run_id"])[0] == "QUEUED"  # nothing ran in the worker


def test_only_the_attested_agent_itself_may_be_a_runner_and_only_in_service_mode(
    rt_url: str, owner_url: str
) -> None:
    w = World(rt_url, owner_url).start()
    with TestClient(
        service_app(w, access_readiness_runner_min_attestation=3), base_url="https://id.zoiko.test"
    ) as http:
        release(http, w)
        queued = make_run(w, "idem-runner-3", {})
        url = f"{BASE}/runner/claim"
        person = http.post(url, headers=w.bearer(w.admin), json={})
        assert person.status_code == 403 and person.json()["error"]["code"] == "RUNNER_NOT_AGENT"
        low = http.post(
            url, headers=agent_token(w), json={}
        )  # the fixture's attestation is below level 3
        assert low.status_code == 403 and low.json()["error"]["code"] == "RUNNER_NOT_ATTESTED"
        assert state_of(w, queued["run_id"])[0] == "QUEUED"  # the run stays queued
    with TestClient(
        w.on(), base_url="https://id.zoiko.test"
    ) as http:  # a cell that runs the agent itself
        off = http.post(url, headers=agent_token(w), json={})
        assert off.status_code == 409 and off.json()["error"]["code"] == "RUNNER_NOT_ENABLED"


def test_a_result_that_does_not_match_what_the_cell_served_is_refused_and_writes_nothing(
    rt_url: str, owner_url: str
) -> None:
    w = World(rt_url, owner_url).start()
    with TestClient(service_app(w), base_url="https://id.zoiko.test") as http:
        with_a_finding(w, http)
        queued = make_run(w, "idem-runner-4", {})
        client = cell_client(http, w)
        got = client.claim()
        assert got["claimed"] and got["run_id"] == queued["run_id"]
        again = client.claim()  # a second claim finds nothing: one run, one holder
        assert again["claimed"] is False
        early = http.post(
            f"{BASE}/runner/runs/{got['run_id']}/result",
            headers=agent_token(w),
            json={
                "rule_set_version": got["rule_set_version"],
                "result_digest": "sha256:" + "a" * 64,
            },
        )
        assert (
            early.status_code == 409 and early.json()["error"]["code"] == "RUN_NOT_READ"
        )  # it must read first
        for kind in got["kinds"]:
            client.read(got["run_id"], kind, client.grant(got["run_id"], kind)["grant"])
        refused = client.result(
            got["run_id"],
            rule_set_version=got["rule_set_version"],
            result_digest="sha256:" + "b" * 64,
        )
        assert refused["accepted"] is False and refused["reason"] == "RESULT_MISMATCH"
        assert state_of(w, got["run_id"])[0] == "FAILED" and proposals(w) == 0
        ended = [
            r[0]
            for r in w.owner(
                "SELECT event_type FROM agent.access_review_evidence WHERE tenant_id = :t AND run_id = :r",
                r=uuid.UUID(got["run_id"]),
            )
        ]
        assert (
            "credential_revoked" in ended and "run_failed" in ended
        )  # the run's credential ended with it


def test_a_stop_after_the_claim_ends_the_run_at_the_next_heartbeat(
    rt_url: str, owner_url: str
) -> None:
    w = World(rt_url, owner_url).start()
    with TestClient(service_app(w), base_url="https://id.zoiko.test") as http:
        release(http, w)
        queued = make_run(w, "idem-runner-5", {})
        client = cell_client(http, w)
        got = client.claim()
        assert got["claimed"]
        assert client.heartbeat(got["run_id"])["continue"] is True
        paused = http.post(f"{BASE}/agents/{w.daara}:pause", headers=w.bearer(w.admin), json={})
        assert paused.status_code == 200, paused.text
        stopped = client.heartbeat(got["run_id"])
        assert stopped["continue"] is False and stopped["run"]["state"] == "CANCELED"
        assert state_of(w, queued["run_id"])[0] == "CANCELED"


def test_a_runner_that_goes_quiet_loses_the_run_once_and_the_second_loss_fails_it_visibly(
    rt_url: str, owner_url: str
) -> None:
    w = World(rt_url, owner_url).start()
    with TestClient(service_app(w), base_url="https://id.zoiko.test") as http:
        release(http, w)
        queued = make_run(w, "idem-runner-6", {})
        client = cell_client(http, w)
        assert client.claim()["claimed"]
    later = datetime.now(UTC) + timedelta(hours=1)

    async def sweep(c: Any) -> dict[str, Any]:
        return await runner.sweep_lost_claims(c, runtime(runner_mode="service"), later)

    first = w.db(sweep)
    assert first["requeued"] == 1 and first["failed"] == 0
    state, _attempt, claimed_by, _ = state_of(w, queued["run_id"])
    assert state == "QUEUED" and claimed_by is None  # taken back, queued again

    with TestClient(service_app(w), base_url="https://id.zoiko.test") as http:
        assert cell_client(http, w).claim()["claimed"]  # the second attempt
    assert w.db(sweep)["failed"] == 1
    state, _, _, codes = state_of(w, queued["run_id"])
    assert state == "FAILED" and "RUNNER_LOST" in codes  # visible, not silent
    assert w.db(sweep) == {"enabled": True, "requeued": 0, "failed": 0, "errors": 0}


def test_a_read_needs_the_grant_the_cell_gave_for_exactly_that_read(
    rt_url: str, owner_url: str
) -> None:
    w = World(rt_url, owner_url).start()
    with TestClient(service_app(w), base_url="https://id.zoiko.test") as http:
        release(http, w)
        make_run(w, "idem-runner-7", {})
        client = cell_client(http, w)
        got = client.claim()
        run_id, kinds = got["run_id"], got["kinds"]

        def refused(**body: Any) -> str:
            r = http.post(f"{BASE}/runner/runs/{run_id}/read", headers=agent_token(w), json=body)
            assert r.status_code == 403, r.text
            return str(r.json()["error"]["code"])

        assert refused(kind=kinds[0]) == "READ_GRANT_MISSING"  # no grant: nothing is read
        assert refused(kind=kinds[0], grant="not.a.token") == "READ_GRANT_INVALID"
        mine = client.grant(run_id, kinds[0])["grant"]
        other = kinds[1] if len(kinds) > 1 else None
        if other:
            assert (
                refused(kind=other, grant=mine) == "READ_GRANT_TOOL"
            )  # a grant for one kind does not open another
        assert client.read(run_id, kinds[0], mine)["ended"] is False
        assert refused(kind=kinds[0], grant=mine) == "READ_GRANT_REPLAYED"  # single use
        receipts = w.owner(
            "SELECT count(*) FROM agent.access_review_read_grant WHERE tenant_id = :t AND run_id = :r AND resource LIKE 'runner:%' AND redeemed_at IS NOT NULL AND result_sha256 IS NOT NULL",
            r=uuid.UUID(run_id),
        )[0][0]
        assert (
            receipts == 1
        )  # the runner's grant is a receipt with the digest of what its read returned


def test_a_heartbeat_renews_the_five_minute_credential_up_to_a_ceiling(
    rt_url: str, owner_url: str
) -> None:
    w = World(rt_url, owner_url).start()
    with TestClient(
        service_app(w, access_readiness_runner_max_run_seconds=600),
        base_url="https://id.zoiko.test",
    ) as http:
        release(http, w)
        make_run(w, "idem-runner-8", {})
        client = cell_client(http, w)
        got = client.claim()
        run_id = got["run_id"]
        assert got["max_run_seconds"] == 600
        soon = (datetime.now(UTC) + timedelta(seconds=30)).isoformat()
        w.owner(
            "UPDATE agent.access_review_run SET claim_lease = jsonb_set(claim_lease, '{expires_at}', to_jsonb(CAST(:e AS text))) WHERE run_id = :r RETURNING run_id",
            e=soon,
            r=uuid.UUID(run_id),
        )  # the credential is about to end
        beat = client.heartbeat(run_id)
        assert beat["continue"] is True
        assert datetime.fromisoformat(beat["credential_expires_at"]) > datetime.now(
            UTC
        ) + timedelta(minutes=4)

    issued = datetime.fromisoformat(
        w.owner(
            "SELECT claim_lease->>'issued_at' FROM agent.access_review_run WHERE run_id = :r",
            r=uuid.UUID(run_id),
        )[0][0]
    )

    async def late(c: Any) -> dict[str, Any]:
        # nine minutes into a run whose ceiling is ten: the credential is renewed only as far as the ceiling
        return await runner.heartbeat(
            c,
            runtime(runner_mode="service", runner_max_run_seconds=600),
            w.tenant,
            w.daara,
            run_id,
            now=issued + timedelta(minutes=9),
        )

    out = w.db(late)
    assert out["continue"] is True
    assert datetime.fromisoformat(out["credential_expires_at"]) == issued + timedelta(
        seconds=600
    )  # never past the ceiling


def test_the_attestation_level_gate_holds_at_level_two_and_a_downgrade_is_refused(
    rt_url: str, owner_url: str
) -> None:
    """The fixture attests the agent at level 2, so a runner that needs level 2 is let in; the same gate refuses it once its attestation falls to level 1 (level 3 is refused above)."""
    w = World(rt_url, owner_url).start()
    with TestClient(
        service_app(w, access_readiness_runner_min_attestation=2), base_url="https://id.zoiko.test"
    ) as http:
        release(http, w)
        make_run(w, "idem-runner-9", {})
        assert cell_client(http, w).claim()["claimed"] is True  # level 2 holds
        w.owner(
            "UPDATE agent.workload_attestation SET level = 1 WHERE tenant_id = :t RETURNING attestation_id"
        )
        make_run(w, "idem-runner-10", {})
        low = http.post(f"{BASE}/runner/claim", headers=agent_token(w), json={})
        assert (
            low.status_code == 403 and low.json()["error"]["code"] == "RUNNER_NOT_ATTESTED"
        )  # level 1 is not enough where 2 is required
