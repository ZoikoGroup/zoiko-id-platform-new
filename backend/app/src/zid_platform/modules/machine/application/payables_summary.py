"""The daily summary of the bill agent's work (CR-191).

Once a day per company, the finance contact (the Owner when the company has none) is told what the company's agents did with bills in the last
period: how many they approved and for how much, and how many they sent to people. It is the only notice of an agent approval, so a company never
has to open the Bills page to learn that money was approved in its name. A company whose agents did nothing gets no email; its period still moves
on. The worker runs this for every company; one company failing never stops another. The event carries counts and totals only: no supplier, no
bill reference, no person.
"""

from __future__ import annotations

import logging
from datetime import datetime, timedelta
from typing import Any

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncConnection
from zid_db import in_tenant
from zid_outbox import emit, next_version

from zid_platform.modules.machine.domain.payables import summary_totals

log = logging.getLogger("zid.payables.summary")
PERIOD = timedelta(hours=24)
EVENT = "payables.agent.daily_summary"


async def send_due(conn: AsyncConnection, now: datetime) -> dict[str, Any]:
    """Companies whose last summary period ended a day or more ago: count what their agents did since, raise one event when there was anything,
    and move the period on either way. A company never summarised starts with the last day."""
    due = (
        await conn.execute(
            text(
                "SELECT tenant_id, agent_summary_through FROM agent.payables_policy "
                "WHERE agent_summary_through IS NULL OR agent_summary_through <= :cut ORDER BY tenant_id"
            ),
            {"cut": now - PERIOD},
        )
    ).all()
    sent = 0
    quiet = 0
    for row in due:
        tenant = str(row.tenant_id)
        since = row.agent_summary_through or (now - PERIOD)
        try:
            async with conn.begin_nested(), in_tenant(conn, tenant):
                moved = await conn.execute(
                    text(
                        "UPDATE agent.payables_policy SET agent_summary_through = :now WHERE tenant_id = :t "
                        "AND agent_summary_through IS NOT DISTINCT FROM :since RETURNING tenant_id"
                    ),
                    {"now": now, "t": row.tenant_id, "since": row.agent_summary_through},
                )
                if moved.first() is None:  # another pass took this period
                    continue
                rows = (
                    await conn.execute(
                        text(
                            "SELECT e.event, b.currency, count(*) AS n, coalesce(sum(b.amount), 0) AS total FROM agent.payable_bill_event e "
                            "JOIN agent.payable_bill b ON b.bill_id = e.bill_id WHERE e.tenant_id = :t AND e.actor_type = 'AGENT' "
                            "AND e.event IN ('APPROVED', 'SENT_TO_PEOPLE') AND e.at > :since AND e.at <= :now GROUP BY e.event, b.currency"
                        ),
                        {"t": row.tenant_id, "since": since, "now": now},
                    )
                ).all()
                s = summary_totals([(r.event, r.currency, int(r.n), r.total) for r in rows])
                if s["approved"] == 0 and s["sent_to_people"] == 0:
                    quiet += 1
                    continue
                period = f"{tenant}:{now.date().isoformat()}"
                await emit(
                    conn, name=EVENT, tenant_id=tenant, aggregate_type="payables_summary", aggregate_id=period,
                    aggregate_version=await next_version(conn, "payables_summary", period),
                    data={**s, "period_start": since.isoformat(), "period_end": now.isoformat()},
                )  # fmt: skip
                sent += 1
        except Exception:
            log.exception("could not summarise the bill agent's day for %s", tenant)
    return {"summaries": sent, "quiet": quiet}
