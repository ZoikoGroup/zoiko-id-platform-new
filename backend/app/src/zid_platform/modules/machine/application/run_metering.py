"""An agent the platform runs itself holds no token on the wire, so each of its runs counts as one machine grant (M2M_GRANT)."""

from __future__ import annotations

from datetime import datetime
from typing import Any

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncConnection

from zid_platform.modules.commercial.ports import key_m2m, record_billable
from zid_platform.modules.mandate.ports import limits_by_executor


def key_agent_run(run_id: str) -> str:
    return key_m2m(f"agent-run:{run_id}")


async def bill_agent_run(
    conn: AsyncConnection, tenant_id: str, agent_id: str, run_id: str, at: datetime
) -> None:
    await record_billable(
        conn, tenant_id=tenant_id, meter="M2M_GRANT", key=key_agent_run(run_id), at=at, principal_class="NON_HUMAN",
        source_request_id=f"agent:{agent_id}",  # which agent, so a customer can explain the count
    )  # fmt: skip


async def agent_runs_between(
    conn: AsyncConnection, start: datetime, end: datetime
) -> list[tuple[str, datetime]]:
    """(run id, when) of this tenant's platform-run agent runs in [start, end), for billing reconciliation."""
    rows = (
        await conn.execute(
            text(
                "SELECT run_id, created_at AS at FROM agent.tool_run WHERE created_at >= :s AND created_at < :e "
                "UNION ALL SELECT run_id, completed_at FROM agent.daara_run_result WHERE completed_at >= :s AND completed_at < :e ORDER BY at"
            ),
            {"s": start, "e": end},
        )
    ).all()
    return [(str(r[0]), r[1]) for r in rows]


async def runs_by_company(
    conn: AsyncConnection, start: datetime, end: datetime
) -> dict[str, list[tuple[str, datetime]]]:
    """Worker pass (BYPASSRLS): every company's platform-run agent runs in [start, end), each kept under the company that owns it."""
    rows = (
        await conn.execute(
            text(
                "SELECT tenant_id, run_id, created_at AS at FROM agent.tool_run WHERE created_at >= :s AND created_at < :e "
                "UNION ALL SELECT tenant_id, run_id, completed_at FROM agent.daara_run_result WHERE completed_at >= :s AND completed_at < :e"
            ),
            {"s": start, "e": end},
        )
    ).all()
    out: dict[str, list[tuple[str, datetime]]] = {}
    for tenant_id, run_id, at in rows:
        out.setdefault(str(tenant_id), []).append((str(run_id), at))
    return out


async def agent_usage(
    conn: AsyncConnection, start: datetime, end: datetime, now: datetime
) -> list[dict[str, Any]]:
    """Each agent the company still has: its runs in [start, end) (one machine grant each) and how much of each live mandate limit is used."""
    agents = (
        await conn.execute(
            text(
                "SELECT agent_principal_id, agent_name, status::text AS status FROM agent.agent_profile "
                "WHERE status NOT IN ('REVOKED', 'RETIRED') ORDER BY agent_name LIMIT 500"
            )
        )
    ).all()
    runs: dict[Any, int] = dict(
        (
            await conn.execute(
                text(
                    "SELECT agent_id, count(*) FROM (SELECT agent_id FROM agent.tool_run WHERE created_at >= :s AND created_at < :e "
                    "UNION ALL SELECT agent_principal_id FROM agent.daara_run_result WHERE completed_at >= :s AND completed_at < :e) r GROUP BY agent_id"
                ),
                {"s": start, "e": end},
            )
        )
        .tuples()
        .all()
    )
    limits: dict[str, list[dict[str, Any]]] = {}
    for m in await limits_by_executor(conn, now):
        limits.setdefault(str(m["executor_principal_id"]), []).append(
            {
                "limit": None if m["value_limit"] is None else f"{m['value_limit']:.2f}",
                "used": f"{m['used']:.2f}",
                "currency": m["currency"],
                "valid_to": m["valid_to"].isoformat(),
            }
        )
    return [
        {
            "agent_id": str(a.agent_principal_id),
            "name": a.agent_name,
            "status": a.status,
            "runs": int(runs.get(a.agent_principal_id, 0)),
            "limits": limits.get(str(a.agent_principal_id), []),
        }
        for a in agents
    ]
