"""The monthly settlement rows in PostgreSQL (migration verify_api_0023). Tenant-isolated for writes; the operator may read every company's plans and settlements."""

from __future__ import annotations

import uuid
from datetime import date, datetime
from decimal import Decimal
from typing import Any

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncConnection

_COLS = "settlement_id, tenant_id, subscription_id, month, tier, currency, charge, minimum_monthly, checks, usage_amount, prepaid, amount_due, tax_amount, tax_code, status, payment_ref, failure_code, attempts, created_at, settled_at"


def _row(r: Any) -> dict[str, Any]:
    return dict(r._mapping)


async def plans_in_month(conn: AsyncConnection, month: date, nxt: date) -> list[dict[str, Any]]:
    """The plan each company had that month: the newest one that started before the month ended and had not ended before it began. Operator scope."""
    rows = (
        await conn.execute(
            text(
                "SELECT DISTINCT ON (tenant_id) subscription_id, tenant_id, tier, currency, charge, minimum_monthly, country, activated_at "
                "FROM verify.people_subscription WHERE status IN ('ACTIVE', 'SUPERSEDED') AND activated_at < :b AND (ended_at IS NULL OR ended_at >= :a) "
                "ORDER BY tenant_id, activated_at DESC"
            ),
            {"a": month, "b": nxt},
        )
    ).all()
    return [_row(r) for r in rows]


async def get(conn: AsyncConnection, tenant_id: str, month: date) -> dict[str, Any] | None:
    r = (
        await conn.execute(
            text(
                f"SELECT {_COLS} FROM verify.people_settlement WHERE tenant_id = :t AND month = :m"
            ),
            {"t": uuid.UUID(tenant_id), "m": month},
        )
    ).first()
    return _row(r) if r else None


async def insert(
    conn: AsyncConnection,
    *,
    tenant_id: str,
    plan: dict[str, Any],
    month: date,
    checks: int,
    usage_amount: Decimal,
    prepaid: Decimal,
    amount_due: Decimal,
    created_by: str,
) -> dict[str, Any]:
    r = (
        await conn.execute(
            text(
                "INSERT INTO verify.people_settlement (tenant_id, subscription_id, month, tier, currency, charge, minimum_monthly, checks, usage_amount, prepaid, amount_due, status, created_by) "
                f"VALUES (:t, :s, :m, :k, :c, :ch, :mn, :n, :u, :p, :d, 'FAILED', :by) RETURNING {_COLS}"
            ),
            {
                "t": uuid.UUID(tenant_id),
                "s": plan["subscription_id"],
                "m": month,
                "k": plan["tier"],
                "c": plan["currency"],
                "ch": plan["charge"],
                "mn": plan["minimum_monthly"],
                "n": checks,
                "u": usage_amount,
                "p": prepaid,
                "d": amount_due,
                "by": uuid.UUID(created_by),
            },
        )
    ).one()
    return _row(r)


async def record_result(
    conn: AsyncConnection,
    settlement_id: str,
    *,
    status: str,
    payment_ref: str | None,
    failure_code: str | None,
    attempts: int,
    now: datetime,
    tax_amount: Decimal = Decimal(0),
    tax_code: str | None = None,
) -> None:
    await conn.execute(
        text(
            "UPDATE verify.people_settlement SET status = :s, payment_ref = :p, failure_code = :f, attempts = :a, settled_at = :n, tax_amount = :tx, tax_code = :tc WHERE settlement_id = :i"
        ),
        {
            "s": status,
            "p": payment_ref,
            "f": failure_code,
            "a": attempts,
            "n": now,
            "i": uuid.UUID(settlement_id),
            "tx": tax_amount,
            "tc": tax_code,
        },
    )


async def for_tenant(
    conn: AsyncConnection, tenant_id: str, *, limit: int = 12
) -> list[dict[str, Any]]:
    rows = (
        await conn.execute(
            text(
                f"SELECT {_COLS} FROM verify.people_settlement WHERE tenant_id = :t ORDER BY month DESC LIMIT :n"
            ),
            {"t": uuid.UUID(tenant_id), "n": limit},
        )
    ).all()
    return [_row(r) for r in rows]


async def for_month(conn: AsyncConnection, month: date) -> list[dict[str, Any]]:
    rows = (
        await conn.execute(
            text(
                f"SELECT {_COLS} FROM verify.people_settlement WHERE month = :m ORDER BY tenant_id"
            ),
            {"m": month},
        )
    ).all()
    return [_row(r) for r in rows]
