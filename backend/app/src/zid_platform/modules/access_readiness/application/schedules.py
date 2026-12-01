"""The worker step that starts scheduled runs, and resuming a schedule that paused itself (design: docs/specs/daara-remaining-design.md item 2).

A schedule is part of the approved scope, so a slot only starts a run while the setup is approved with that schedule. Each slot starts ONE run with the idempotency key
`sched:{setup}:{slot}`: a retry or a second worker never starts the same slot twice. If the system was down across several slots, exactly one catch-up run is started
(never one per missed slot) and the run records `scheduled_for` next to its own start so a late run is visible as late. The run goes through the same preflight, the same limits
and the same review as a manual one; it is started by a fixed system principal, never a person. Three scheduled runs in a row that ended DENIED or FAILED pause the schedule;
a person resumes it, and a resumed schedule does not replay the slots it missed.
"""

from __future__ import annotations

import logging
from datetime import datetime, timedelta
from typing import Any

from sqlalchemy.ext.asyncio import AsyncConnection

from zid_platform.modules.access_readiness.application import common
from zid_platform.modules.access_readiness.application.common import Runtime, record, utcnow
from zid_platform.modules.access_readiness.application.observe import run_log
from zid_platform.modules.access_readiness.application.runs import start_run
from zid_platform.modules.access_readiness.domain.policy import ReadinessError, SetupStatus
from zid_platform.modules.access_readiness.domain.rules import PURPOSE
from zid_platform.modules.access_readiness.domain.schedule import (
    AUTO_PAUSE_AFTER,
    PAUSED_AFTER_FAILURES,
    next_due,
    parse,
    slot_key,
)
from zid_platform.modules.access_readiness.infrastructure import store
from zid_platform.modules.notification.ports import AlertDraft, Severity, raise_alert

log = logging.getLogger("zid.access_readiness")
SCHEDULE_LIMIT = 25
PARKED_DAYS = 30  # a state row whose setup no longer has an approved schedule is looked at again after this long (or when a new approval resets it)
FAILED_STATES = frozenset({"DENIED", "FAILED"})


async def _pause(conn: AsyncConnection, tenant_id: str, row: dict[str, Any], now: datetime) -> None:
    await store.upsert_schedule_state(
        conn,
        tenant_id,
        row["setup_id"],
        next_due=row["next_due"],
        consecutive_failures=AUTO_PAUSE_AFTER,
        paused_reason=PAUSED_AFTER_FAILURES,
    )
    await record(
        conn,
        tenant_id,
        name=common.SCHEDULE_PAUSED,
        event=False,
        aggregate_type="agent_setup",
        aggregate_id=row["setup_id"],
        actor=store.SCHEDULER,
        actor_type="SYSTEM",
        data={"agent_id": row["agent_principal_id"], "reason": PAUSED_AFTER_FAILURES},
    )
    draft = AlertDraft(
        severity=Severity.MEDIUM,
        kind=common.SCHEDULE_PAUSED,
        title="An access readiness schedule paused itself",
        body=f"The last {AUTO_PAUSE_AFTER} scheduled runs ended denied or failed, so the schedule stopped. Nothing was changed. A person can resume it after looking at why.",
        object_type="agent_setup",
        object_ref=row["setup_id"],
        href=f"/admin/agents/readiness/{row['agent_principal_id']}",
        recommended_action="For the agent's sponsor: open the agent, check the last runs, then resume the schedule.",
        is_task=True,
        mandatory=True,
        correlation_key=f"{common.SCHEDULE_PAUSED}:{row['setup_id']}:{row['next_due'].isoformat()}",
    )
    try:
        async with conn.begin_nested():
            await raise_alert(conn, tenant_id, draft, now=now)
    except Exception:  # noqa: BLE001 - the pause stands; a missed notice never changes it
        log.warning("access readiness schedule pause notice failed setup=%s", row["setup_id"])


async def _one(
    conn: AsyncConnection, rt: Runtime, row: dict[str, Any], now: datetime, counts: dict[str, int]
) -> None:
    tenant_id = str(row["tenant_id"])
    sched = parse(str(row["schedule"]))
    setup = await store.load_setup(conn, str(row["agent_principal_id"]))
    if sched is None or setup is None or setup["status"] != SetupStatus.APPROVED.value:
        # no approved schedule any more (paused, changed and not yet approved, or switched off): no run, and the slot is not "owed"
        await store.upsert_schedule_state(
            conn,
            tenant_id,
            row["setup_id"],
            next_due=next_due(sched, now) if sched else now + timedelta(days=PARKED_DAYS),
        )
        counts["parked"] += 1
        return
    state = await store.load_schedule_state(conn, str(row["setup_id"]))
    recent = await store.last_scheduled_runs(
        conn,
        str(row["agent_principal_id"]),
        AUTO_PAUSE_AFTER,
        since=state["resumed_at"] if state else None,
    )
    if len(recent) == AUTO_PAUSE_AFTER and all(r["state"] in FAILED_STATES for r in recent):
        await _pause(conn, tenant_id, row, now)
        counts["paused"] += 1
        return
    slot: datetime = row["next_due"]
    try:
        run, created = await start_run(
            conn,
            rt,
            tenant_id,
            actor=store.SCHEDULER,
            agent_id=str(row["agent_principal_id"]),
            idempotency_key=slot_key(row["setup_id"], slot),
            purpose=PURPOSE,
            selector={"kind": "all"},
            mode="scheduled",
            trace_id=f"sched-{str(row['setup_id'])[:8]}",
            scheduled_for=slot,
        )
        counts["started" if created else "already"] += 1
        await store.upsert_schedule_state(
            conn,
            tenant_id,
            row["setup_id"],
            next_due=next_due(sched, now),  # exactly one catch-up run, never one per missed slot
            last_slot=slot,
            last_run_id=run["run_id"],
        )
    except ReadinessError as e:
        counts["refused"] += 1
        run_log(
            {"run_id": "-", "trace_id": f"sched-{str(row['setup_id'])[:8]}"},
            "scheduled slot refused code=%s",
            e.code,
            level=logging.WARNING,
        )
        await store.upsert_schedule_state(
            conn, tenant_id, row["setup_id"], next_due=next_due(sched, now)
        )


async def run_due_schedules(
    conn: AsyncConnection, rt: Runtime, now: datetime | None = None, *, limit: int = SCHEDULE_LIMIT
) -> dict[str, Any]:
    """The worker step, on the worker's BYPASSRLS connection. Off unless the cell has the agent and schedules switched on. Each row runs under its own company's scope
    and in its own savepoint, so one that breaks never stops the others."""
    if not (rt.enabled and rt.schedules_enabled):
        return {"enabled": False}
    clock = now or utcnow()
    counts = {
        "adopted": 0,
        "started": 0,
        "already": 0,
        "parked": 0,
        "paused": 0,
        "refused": 0,
        "errors": 0,
    }
    try:
        for row in await store.schedulable_setups(
            conn, limit
        ):  # an approved schedule that has no state yet starts counting from now
            sched = parse(str(row["schedule"]))
            if sched is None:
                continue
            await store.use_tenant(conn, str(row["tenant_id"]))
            await store.upsert_schedule_state(
                conn, str(row["tenant_id"]), row["setup_id"], next_due=next_due(sched, clock)
            )
            counts["adopted"] += 1
        for row in await store.due_schedules(conn, clock, limit):
            await store.use_tenant(conn, str(row["tenant_id"]))
            try:
                async with conn.begin_nested():
                    await _one(conn, rt, row, clock, counts)
            except Exception as e:  # noqa: BLE001 - one schedule's failure never stops the pass
                counts["errors"] += 1
                log.error("access readiness schedule failed error=%s", type(e).__name__)
    finally:
        await store.use_tenant(conn, "")
    return {"enabled": True, **counts}


async def resume_schedule(
    conn: AsyncConnection,
    rt: Runtime,
    tenant_id: str,
    *,
    actor: str,
    agent_id: str,
    now: datetime | None = None,
) -> dict[str, Any]:
    """A person resumes a schedule that paused itself. It starts counting from now: the slots it missed are not replayed."""
    if not rt.enabled:
        raise ReadinessError("FEATURE_DISABLED")
    setup = await store.load_setup(conn, agent_id)
    if setup is None:
        raise ReadinessError("SETUP_NOT_FOUND")
    sched = parse(str(setup.get("schedule") or "none"))
    state = await store.load_schedule_state(conn, setup["setup_id"])
    if sched is None or state is None or not state["paused_reason"]:
        raise ReadinessError("SCHEDULE_NOT_PAUSED", "this agent has no paused schedule")
    clock = now or utcnow()
    await store.upsert_schedule_state(
        conn,
        tenant_id,
        setup["setup_id"],
        next_due=next_due(sched, clock),
        consecutive_failures=0,
        clear_pause=True,
    )
    await record(
        conn,
        tenant_id,
        name=common.SCHEDULE_RESUMED,
        event=False,
        aggregate_type="agent_setup",
        aggregate_id=setup["setup_id"],
        actor=actor,
        data={"agent_id": agent_id},
    )
    return await schedule_view(conn, agent_id)


async def schedule_view(conn: AsyncConnection, agent_id: str) -> dict[str, Any]:
    """What the agent page shows: the plain sentence, the next run, the last scheduled run and whether it paused itself."""
    setup = await store.load_setup(conn, agent_id)
    if setup is None:
        raise ReadinessError("SETUP_NOT_FOUND")
    sched = parse(str(setup.get("schedule") or "none"))
    state = await store.load_schedule_state(conn, setup["setup_id"]) if sched else None
    return {
        "schedule": str(setup.get("schedule") or "none"),
        "sentence": sched.sentence() if sched else None,
        "approved": setup["status"] == SetupStatus.APPROVED.value,
        "next_due": state["next_due"].isoformat() if state else None,
        "last_slot": state["last_slot"].isoformat() if state and state["last_slot"] else None,
        "last_run_id": state["last_run_id"] if state else None,
        "paused_reason": state["paused_reason"] if state else None,
    }
