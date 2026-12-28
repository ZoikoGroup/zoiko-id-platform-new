"""What a company used, by SKU, in Postgres (migration commercial_0051). Tenant-scoped: every call runs inside the company's own transaction."""

from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncConnection


async def record(
    conn: AsyncConnection,
    *,
    tenant_id: str,
    sku: str,
    quantity: int,
    key: str,
    at: datetime,
) -> bool:
    """Record one batch of units. True when it was new, False when the same key was already recorded (a retry or a duplicate delivery counts once)."""
    res = await conn.execute(
        text(
            "INSERT INTO commercial.sku_usage (tenant_id, sku, quantity, occurred_at, idempotency_key) "
            "VALUES (:t, :s, :q, :at, :k) ON CONFLICT (tenant_id, idempotency_key) DO NOTHING"
        ),
        {"t": uuid.UUID(tenant_id), "s": sku, "q": quantity, "at": at, "k": key},
    )
    return bool(res.rowcount)


async def totals(
    conn: AsyncConnection, *, tenant_id: str, start: datetime, end: datetime
) -> dict[str, int]:
    """The units used by SKU in [start, end)."""
    rows = (
        await conn.execute(
            text(
                "SELECT sku, sum(quantity)::bigint AS n FROM commercial.sku_usage "
                "WHERE tenant_id = :t AND occurred_at >= :a AND occurred_at < :b GROUP BY sku ORDER BY sku"
            ),
            {"t": uuid.UUID(tenant_id), "a": start, "b": end},
        )
    ).all()
    return {r.sku: int(r.n) for r in rows}
