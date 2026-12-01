"""Scheduled runs of the access readiness agent (access_readiness_0005), against PostgreSQL.

A schedule is part of the approved scope; a due slot starts exactly one run; downtime means one catch-up run; three failed runs in a row pause it; resuming does not replay.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any

from access_readiness_fixture import REGION, World, runtime
from fastapi.testclient import TestClient
from test_access_readiness_pg import BASE, body, execute
from zid_platform.modules.access_readiness.application import schedules
from zid_platform.modules.access_readiness.infrastructure import store

DAILY = "daily@07:00"


def on(w: World) -> Any:
    return w.app(
        access_readiness_enabled=True,
        access_readiness_regions=(REGION,),
        access_readiness_schedules=True,
    )


def rt() -> Any:
    return runtime(schedules_enabled=True)


def release(http: TestClient, w: World, schedule: str = DAILY) -> None:
    adm, apr = w.bearer(w.admin), w.bearer(w.approver)
    made = http.post(f"{BASE}/agents", headers=adm, json=body(agent=w.daara, schedule=schedule))
    assert made.status_code == 201, made.text
    assert http.post(f"{BASE}/agents/{w.daara}/dry-runs", headers=adm, json={}).json()["passed"]
    assert http.post(f"{BASE}/agents/{w.daara}/publish-requests", headers=adm).status_code == 201
    done = http.post(f"{BASE}/agents/{w.daara}/publish-requests:approve", headers=apr)
    assert done.json()["status"] == "APPROVED", done.text


def passes(w: World, now: datetime) -> dict[str, Any]:
    async def go(c: Any) -> dict[str, Any]:
        return await schedules.run_due_schedules(c, rt(), now)

    return w.db(go)  # type: ignore[no-any-return]


def scheduled_runs(w: World) -> list[Any]:
    return w.owner(
        "SELECT run_id, state, mode, scheduled_for FROM agent.access_review_run WHERE tenant_id = :t AND mode = 'scheduled' ORDER BY scheduled_for"
    )


def state_row(w: World) -> Any:
    return w.owner(
        "SELECT next_due, consecutive_failures, paused_reason FROM agent.access_review_schedule_state WHERE tenant_id = :t"
    )[0]


def test_a_schedule_is_refused_while_the_cell_has_schedules_off_and_changes_the_digest(
    rt_url: str, owner_url: str
) -> None:
    w = World(rt_url, owner_url).start()
    adm = w.bearer(w.admin)
    with TestClient(w.on(), base_url="https://id.zoiko.test") as http:  # schedules switched off
        refused = http.post(f"{BASE}/agents", headers=adm, json=body(agent=w.daara, schedule=DAILY))
        assert (
            refused.status_code == 422 and refused.json()["error"]["code"] == "SCHEDULES_DISABLED"
        )
    with TestClient(on(w), base_url="https://id.zoiko.test") as http:
        bad = http.post(f"{BASE}/agents", headers=adm, json=body(agent=w.daara, schedule="hourly"))
        assert bad.status_code == 422 and bad.json()["error"]["code"] == "SCHEDULE_INVALID"
        none = http.post(f"{BASE}/agents", headers=adm, json=body(agent=w.daara)).json()
        assert none["scope"]["schedule"] == "none"
        changed = http.patch(
            f"{BASE}/agents/{w.daara}", headers=adm, json={"schedule": DAILY}
        ).json()
        assert (
            changed["scope"]["schedule"] == DAILY
            and changed["scope"]["schedule_sentence"] == "Every day at 07:00 UTC"
        )
        assert (
            changed["scope_digest"] != none["scope_digest"]
        )  # turning it on is a new thing for an independent person to approve
        assert changed["status"] == "DRAFT" and changed["validated"] is False


def test_a_due_slot_starts_one_run_even_when_two_workers_race_and_downtime_is_one_catch_up(
    rt_url: str, owner_url: str
) -> None:
    w = World(rt_url, owner_url).start()
    with TestClient(on(w), base_url="https://id.zoiko.test") as http:
        release(http, w)
        first = http.get(f"{BASE}/agents/{w.daara}/schedule", headers=w.bearer(w.admin)).json()
        assert (
            first["approved"]
            and first["sentence"] == "Every day at 07:00 UTC"
            and first["next_due"]
        )
    # nothing is due before the first slot
    assert scheduled_runs(w) == []
    assert passes(w, datetime.now(UTC))["started"] == 0

    # three days later (the system was "down"): exactly one run, for the first missed slot
    later = datetime.now(UTC) + timedelta(days=3, hours=2)
    one, two = (
        passes(w, later),
        passes(w, later),
    )  # a second worker in the same instant finds nothing owed
    assert one["started"] == 1 and two["started"] == 0
    runs = scheduled_runs(w)
    assert len(runs) == 1 and runs[0][2] == "scheduled" and runs[0][3] is not None
    assert state_row(w)[0] > later  # the next slot is in the future: nothing is replayed

    done = execute(w, str(runs[0][0]), rt=rt())  # the same preflight and rules as a manual run
    assert done["mode"] == "scheduled" and done["state"] in {"COMPLETED", "NEEDS_REVIEW"}
    assert done["initiated_by"] == store.SCHEDULER  # a system principal, never a person


def test_an_unapproved_or_paused_setup_starts_nothing_and_three_failures_pause_the_schedule(
    rt_url: str, owner_url: str
) -> None:
    w = World(rt_url, owner_url).start()
    with TestClient(on(w), base_url="https://id.zoiko.test") as http:
        release(http, w)
        now = datetime.now(UTC)
        for i in range(3):  # three scheduled runs that each ended DENIED
            passes(w, now + timedelta(days=i + 1, hours=3))
            run = scheduled_runs(w)[-1]
            w.owner(
                "UPDATE agent.access_review_run SET state = 'DENIED', terminal_at = now() WHERE run_id = :r AND state = 'QUEUED' RETURNING run_id",
                r=run[0],
            )
        assert len(scheduled_runs(w)) == 3
        result = passes(w, now + timedelta(days=5, hours=3))
        assert result["paused"] == 1 and result["started"] == 0 and len(scheduled_runs(w)) == 3
        assert state_row(w)[2] == "SCHEDULE_PAUSED_AFTER_FAILURES"
        assert passes(w, now + timedelta(days=9))["started"] == 0  # paused stays paused

        # a person resumes it; the slots it missed are not replayed
        back = http.post(f"{BASE}/agents/{w.daara}/schedule:resume", headers=w.bearer(w.admin))
        assert back.status_code == 200 and back.json()["paused_reason"] is None, back.text
        assert passes(w, now + timedelta(days=9))["started"] == 0
        assert (
            http.post(
                f"{BASE}/agents/{w.daara}/schedule:resume", headers=w.bearer(w.admin)
            ).status_code
            == 409
        )

        # pausing the setup withdraws the approval: the schedule starts nothing
        assert http.post(
            f"{BASE}/agents/{w.daara}:pause", headers=w.bearer(w.admin), json={}
        ).status_code in (200, 202)
        far = now + timedelta(days=12)
        before = len(scheduled_runs(w))
        assert passes(w, far)["started"] == 0 and len(scheduled_runs(w)) == before
