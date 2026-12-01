"""The company's limits on the access readiness agent (design: docs/specs/daara-remaining-design.md item 3).

A company sets ceilings on runs a day, runs a month, records a run, proposals a run and proposals waiting for a person. An unset limit is no limit, so a company that
sets nothing behaves exactly as before. The counters are counted from the run and proposal tables themselves, never kept apart, so a crash cannot leak capacity. A refusal is a
recorded DENIED run with BUDGET_POLICY_DENY and the specific reason, and the sponsor is told. `cost_units_per_month` is a ceiling on cost units that are always zero today
(the agent makes no paid call); the field and the refusal path exist so a paid step added later starts under a limit that is already there.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy.ext.asyncio import AsyncConnection

from zid_platform.modules.access_readiness.domain.policy import ReadinessError
from zid_platform.modules.access_readiness.infrastructure import store

log = logging.getLogger("zid.access_readiness")
PLAN_LIMIT = "PLAN_LIMIT"  # added to a refusal that came from the company's plan, not from the company's own setting

RUNS_PER_DAY_EXCEEDED = "RUNS_PER_DAY_EXCEEDED"
RUNS_PER_MONTH_EXCEEDED = "RUNS_PER_MONTH_EXCEEDED"
QUEUE_FULL = "QUEUE_FULL"
COST_CAP_REACHED = "COST_CAP_REACHED"
HARD_MAX_RECORDS = 500  # the ceiling no company limit can raise

# A starting point an owner may apply in one step (design D-C1). Engineering defaults until the owners decide; never applied unless asked.
SUGGESTED = {
    "runs_per_day": 4,
    "runs_per_month": 60,
    "records_per_run": 500,
    "proposals_per_run": 25,
    "open_proposals": 200,
    "cost_units_per_month": 0,
}


@dataclass(frozen=True, slots=True)
class Limits:
    runs_per_day: int | None = None
    runs_per_month: int | None = None
    records_per_run: int | None = None
    proposals_per_run: int | None = None
    open_proposals: int | None = None
    cost_units_per_month: int | None = None

    @classmethod
    def of(cls, row: dict[str, Any] | None) -> Limits:
        if not row:
            return cls()
        return cls(**{f: row.get(f) for f in store.LIMIT_FIELDS})

    def tightened(self, plan: dict[str, int]) -> Limits:
        """The stricter of the company's limits and the plan's, dimension by dimension. A plan limit never loosens a company limit."""

        def stricter(own: int | None, planned: int | None) -> int | None:
            if own is None:
                return planned
            return own if planned is None else min(own, planned)

        return Limits(
            runs_per_day=stricter(self.runs_per_day, plan.get("runs_per_day")),
            runs_per_month=stricter(self.runs_per_month, plan.get("runs_per_month")),
            records_per_run=self.records_per_run,
            proposals_per_run=stricter(self.proposals_per_run, plan.get("proposals_per_run")),
            open_proposals=stricter(self.open_proposals, plan.get("open_proposals")),
            cost_units_per_month=self.cost_units_per_month,
        )

    def records_cap(self, requested: int) -> int:
        """The records one run may read: the request, lowered by the company's ceiling, never above the hard maximum."""
        cap = min(requested, HARD_MAX_RECORDS)
        return min(cap, self.records_per_run) if self.records_per_run else cap


def view(row: dict[str, Any] | None) -> dict[str, Any]:
    return {
        "limits": {f: (row or {}).get(f) for f in store.LIMIT_FIELDS},
        "revision": (row or {}).get("revision", 0),
        "updated_at": row["updated_at"].isoformat() if row and row.get("updated_at") else None,
        "suggested": dict(SUGGESTED),
    }


def _clean(values: dict[str, Any]) -> dict[str, int | None]:
    out: dict[str, int | None] = {}
    for field in store.LIMIT_FIELDS:
        v = values.get(field)
        if v is None:
            out[field] = None
        elif (
            isinstance(v, bool)
            or not isinstance(v, int)
            or v < 0
            or (v == 0 and field != "cost_units_per_month")
        ):
            raise ReadinessError("LIMIT_INVALID", f"{field} must be a whole number above zero")
        else:
            out[field] = v
    day, month = out["runs_per_day"], out["runs_per_month"]
    if day is not None and month is not None and month < day:
        raise ReadinessError("LIMIT_INVALID", "runs_per_month cannot be below runs_per_day")
    records = out["records_per_run"]
    if records is not None and records > HARD_MAX_RECORDS:
        raise ReadinessError("LIMIT_INVALID", f"records_per_run cannot exceed {HARD_MAX_RECORDS}")
    return out


async def get_limits(conn: AsyncConnection) -> dict[str, Any]:
    return view(await store.load_limits(conn))


async def set_limits(
    conn: AsyncConnection,
    tenant_id: str,
    *,
    actor: str,
    values: dict[str, Any],
    expected_revision: int | None,
) -> dict[str, Any]:
    row = await store.save_limits(
        conn, tenant_id, actor=actor, values=_clean(values), expected_revision=expected_revision
    )
    return view(row)


async def limits_for_run(conn: AsyncConnection) -> Limits:
    return Limits.of(await store.load_limits(conn))


async def plan_view(conn: AsyncConnection, enforcement: str) -> dict[str, Any]:
    """What the company's plan allows the agent, for the limits page: the plan, its numbers, whether they count now, and whether Commercial & Finance signed them off."""
    from zid_platform.modules.commercial.ports import agent_run_limits_status, agent_run_plan_limits

    plan_code, plan, counts = await agent_run_plan_limits(conn, enforcement=enforcement)  # type: ignore[arg-type]
    return {
        "plan_code": plan_code,
        "limits": {f: plan.get(f) for f in ("runs_per_day", "runs_per_month", "proposals_per_run", "open_proposals")},
        "counts_now": counts,
        "status": agent_run_limits_status(),
    }


async def effective_limits(conn: AsyncConnection, enforcement: str) -> tuple[Limits, Limits, str, bool]:
    """(the limits this run is held to, the company's own limits, the plan code, whether the plan's limits count now). In `shadow` the plan's numbers do not tighten
    anything: the caller logs what they would have refused. A plan that cannot be read adds no limit."""
    from zid_platform.modules.commercial.ports import agent_run_plan_limits

    own = await limits_for_run(conn)
    try:
        plan_code, plan, counts = await agent_run_plan_limits(conn, enforcement=enforcement)  # type: ignore[arg-type]
    except Exception:  # noqa: BLE001 - an unreadable plan never refuses a run
        log.exception("plan lookup for the access readiness limits failed")
        return own, own, "", False
    return (own.tightened(plan) if counts else own), own, plan_code, counts


async def plan_denial(
    conn: AsyncConnection,
    agent_id: str,
    own: Limits,
    plan_code: str,
    enforcement: str,
    *,
    now: datetime | None = None,
) -> str | None:
    """The refusal only the plan makes (None when the company's own limits would have refused too, or nothing is refused). In `shadow` it is logged and the run goes ahead."""
    from zid_platform.modules.commercial.ports import agent_run_plan_limits

    _, plan, counts = await agent_run_plan_limits(conn, enforcement=enforcement)  # type: ignore[arg-type]
    if not plan:
        return None
    if await run_denial(conn, agent_id, own, now=now):
        return None  # the company's own limit already refuses it
    reason = await run_denial(conn, agent_id, own.tightened(plan), now=now)
    if reason and not counts:
        log.warning("plan shadow denial: access readiness %s plan=%s", reason, plan_code)
        return None
    return reason


async def run_denial(
    conn: AsyncConnection, agent_id: str, limits: Limits, *, now: datetime | None = None
) -> str | None:
    """None when this agent may start another run now; otherwise the specific reason. The run being judged is already counted."""
    clock = now or datetime.now(UTC)
    if (
        limits.runs_per_day is not None
        and await store.count_runs_since(conn, agent_id, clock - timedelta(days=1))
        > limits.runs_per_day
    ):
        return RUNS_PER_DAY_EXCEEDED
    if (
        limits.runs_per_month is not None
        and await store.count_runs_since(conn, agent_id, clock - timedelta(days=30))
        > limits.runs_per_month
    ):
        return RUNS_PER_MONTH_EXCEEDED
    if (
        limits.open_proposals is not None
        and await store.count_open_proposals(conn) >= limits.open_proposals
    ):
        return QUEUE_FULL
    return None
