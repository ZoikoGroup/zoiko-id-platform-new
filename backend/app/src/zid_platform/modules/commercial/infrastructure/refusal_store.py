"""What shadow mode would have refused (PE-1). Recording must never change the answer or break the request it rides on."""

from __future__ import annotations

import logging
from typing import Any

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncConnection

log = logging.getLogger("zid.commercial")


async def record(conn: AsyncConnection, *, kind: str, item: str, reason: str) -> None:
    """One row per company, kind and item. `times` counts at most one sighting a minute, so a busy path does not queue behind one row."""
    try:
        async with conn.begin_nested():
            await conn.execute(
                text(
                    "INSERT INTO commercial.shadow_refusal AS r (tenant_id, kind, item, plan_code, reason) "
                    "SELECT nullif(current_setting('app.tenant_id', true), '')::uuid, :k, :i, "
                    "coalesce((SELECT plan_code FROM commercial.entitlement WHERE state IN ('ACTIVE', 'SUSPENDED') ORDER BY effective_from DESC LIMIT 1), 'DEVELOPER'), :r "
                    "WHERE nullif(current_setting('app.tenant_id', true), '') IS NOT NULL "
                    "ON CONFLICT (tenant_id, kind, item) DO UPDATE SET times = r.times + 1, last_seen = now(), plan_code = excluded.plan_code, reason = excluded.reason "
                    "WHERE r.last_seen < now() - interval '1 minute'"
                ),
                {"k": kind, "i": item[:120], "r": reason[:200]},
            )
    except Exception:
        log.warning("shadow refusal could not be recorded: %s %s", kind, item, exc_info=True)


async def every_company(conn: AsyncConnection, *, limit: int = 5000) -> list[dict[str, Any]]:
    """For the operator plane (`operator_scope`): who enforcement would refuse, newest first."""
    rows = (
        await conn.execute(
            text(
                "SELECT tenant_id, kind, item, plan_code, reason, first_seen, last_seen, times FROM commercial.shadow_refusal ORDER BY last_seen DESC LIMIT :n"
            ),
            {"n": limit},
        )
    ).mappings()
    return [
        {
            **dict(r),
            "tenant_id": str(r["tenant_id"]),
            "first_seen": r["first_seen"].isoformat(),
            "last_seen": r["last_seen"].isoformat(),
        }
        for r in rows
    ]
