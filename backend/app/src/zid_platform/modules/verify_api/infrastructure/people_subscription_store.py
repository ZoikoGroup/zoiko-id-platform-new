"""A company's identity-verification plan in PostgreSQL (migration verify_api_0022). Tenant-scoped by row-level security: a company reads and writes only its own rows."""

from __future__ import annotations

import uuid
from datetime import datetime
from decimal import Decimal
from typing import Any

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncConnection

_COLS = "subscription_id, tenant_id, tier, currency, charge, minimum_monthly, country, tax_amount, tax_code, status, session_id, payment_ref, amount_minor, created_by, created_at, activated_at, ended_at"


def _row(r: Any) -> dict[str, Any]:
    return dict(r._mapping)


async def active(conn: AsyncConnection, tenant_id: str) -> dict[str, Any] | None:
    r = (
        await conn.execute(
            text(
                f"SELECT {_COLS} FROM verify.people_subscription WHERE tenant_id = :t AND status = 'ACTIVE'"
            ),
            {"t": uuid.UUID(tenant_id)},
        )
    ).first()
    return _row(r) if r else None


async def has_paid_active(conn: AsyncConnection) -> bool:
    """Does this company (the connection's row-level scope) hold an ACTIVE identity-verification plan with a monthly minimum? A plan with a minimum becomes ACTIVE only after Stripe reports its payment,
    so this is the record that the plan was paid for. A plan with no minimum is free and answers False. Read only."""
    row = await conn.execute(
        text(
            "SELECT 1 FROM verify.people_subscription WHERE status = 'ACTIVE' AND minimum_monthly > 0 LIMIT 1"
        )
    )
    return row.first() is not None


async def waiting(conn: AsyncConnection, tenant_id: str, tier: str) -> dict[str, Any] | None:
    r = (
        await conn.execute(
            text(
                f"SELECT {_COLS} FROM verify.people_subscription WHERE tenant_id = :t AND tier = :k AND status = 'PENDING_PAYMENT'"
            ),
            {"t": uuid.UUID(tenant_id), "k": tier},
        )
    ).first()
    return _row(r) if r else None


async def get(
    conn: AsyncConnection, tenant_id: str, subscription_id: str, *, lock: bool = False
) -> dict[str, Any] | None:
    r = (
        await conn.execute(
            text(
                f"SELECT {_COLS} FROM verify.people_subscription WHERE tenant_id = :t AND subscription_id = :i"
                + (" FOR UPDATE" if lock else "")
            ),
            {"t": uuid.UUID(tenant_id), "i": uuid.UUID(subscription_id)},
        )
    ).first()
    return _row(r) if r else None


async def latest_waiting(conn: AsyncConnection, tenant_id: str) -> dict[str, Any] | None:
    r = (
        await conn.execute(
            text(
                f"SELECT {_COLS} FROM verify.people_subscription WHERE tenant_id = :t AND status = 'PENDING_PAYMENT' ORDER BY created_at DESC LIMIT 1"
            ),
            {"t": uuid.UUID(tenant_id)},
        )
    ).first()
    return _row(r) if r else None


async def insert_waiting(
    conn: AsyncConnection,
    *,
    tenant_id: str,
    tier: str,
    currency: str,
    charge: Decimal,
    minimum_monthly: Decimal,
    country: str,
    tax_amount: Decimal,
    tax_code: str,
    created_by: str,
) -> dict[str, Any]:
    r = (
        await conn.execute(
            text(
                "INSERT INTO verify.people_subscription (tenant_id, tier, currency, charge, minimum_monthly, country, tax_amount, tax_code, created_by) "
                f"VALUES (:t, :k, :c, :ch, :m, :co, :tx, :tc, :by) RETURNING {_COLS}"
            ),
            {
                "t": uuid.UUID(tenant_id),
                "k": tier,
                "c": currency,
                "ch": charge,
                "m": minimum_monthly,
                "co": country,
                "tx": tax_amount,
                "tc": tax_code,
                "by": uuid.UUID(created_by),
            },
        )
    ).one()
    return _row(r)


async def remember_session(
    conn: AsyncConnection, tenant_id: str, subscription_id: str, session_id: str
) -> None:
    await conn.execute(
        text(
            "UPDATE verify.people_subscription SET session_id = :s WHERE tenant_id = :t AND subscription_id = :i AND status = 'PENDING_PAYMENT'"
        ),
        {"s": session_id, "t": uuid.UUID(tenant_id), "i": uuid.UUID(subscription_id)},
    )


async def supersede_active(conn: AsyncConnection, tenant_id: str, now: datetime) -> None:
    await conn.execute(
        text(
            "UPDATE verify.people_subscription SET status = 'SUPERSEDED', ended_at = :n WHERE tenant_id = :t AND status = 'ACTIVE'"
        ),
        {"t": uuid.UUID(tenant_id), "n": now},
    )


async def mark_active(
    conn: AsyncConnection,
    tenant_id: str,
    subscription_id: str,
    *,
    payment_ref: str,
    amount_minor: int,
    now: datetime,
) -> None:
    await conn.execute(
        text(
            "UPDATE verify.people_subscription SET status = 'ACTIVE', payment_ref = :p, amount_minor = :a, activated_at = :n, ended_at = NULL "
            "WHERE tenant_id = :t AND subscription_id = :i AND status = 'PENDING_PAYMENT'"
        ),
        {
            "p": payment_ref,
            "a": amount_minor,
            "n": now,
            "t": uuid.UUID(tenant_id),
            "i": uuid.UUID(subscription_id),
        },
    )
