"""The identity-verification tier prices in PostgreSQL (migration verify_api_0021). Anyone may read them; only the operator scope may write (`go_live_store.operator_scope`).
A row is never edited: the newest row of a tier is the price in force and every earlier row is the history."""

from __future__ import annotations

import uuid
from decimal import Decimal
from typing import Any

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncConnection

_COLS = "price_id, tier, currency, charge, minimum_monthly, set_by, note, created_at"


async def current(conn: AsyncConnection) -> dict[str, dict[str, Any]]:
    """The price in force for each tier that has one."""
    rows = (
        await conn.execute(
            text(
                f"SELECT DISTINCT ON (tier) {_COLS} FROM verify.people_tier_price ORDER BY tier, created_at DESC, price_id DESC"
            )
        )
    ).all()
    return {r.tier: dict(r._mapping) for r in rows}


async def history(conn: AsyncConnection, *, limit: int = 50) -> list[dict[str, Any]]:
    rows = (
        await conn.execute(
            text(
                f"SELECT {_COLS} FROM verify.people_tier_price ORDER BY created_at DESC, price_id DESC LIMIT :n"
            ),
            {"n": limit},
        )
    ).all()
    return [dict(r._mapping) for r in rows]


async def insert(
    conn: AsyncConnection,
    *,
    tier: str,
    currency: str,
    charge: Decimal,
    minimum_monthly: Decimal,
    set_by: str,
    note: str | None,
) -> dict[str, Any]:
    row = (
        await conn.execute(
            text(
                "INSERT INTO verify.people_tier_price (tier, currency, charge, minimum_monthly, set_by, note) "
                f"VALUES (:t, :c, :ch, :m, :by, :n) RETURNING {_COLS}"
            ),
            {
                "t": tier,
                "c": currency,
                "ch": charge,
                "m": minimum_monthly,
                "by": uuid.UUID(set_by),
                "n": note,
            },
        )
    ).one()
    return dict(row._mapping)
