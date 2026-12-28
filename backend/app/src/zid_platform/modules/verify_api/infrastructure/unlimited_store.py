"""Rows of `verify.unlimited_access` (CR-210). The caller holds the company's scope or the operator scope."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncConnection
from zid_context import uuid7

_COLUMNS = (
    "access_id, tenant_id, reason, granted_by, granted_at, revoked_by, revoked_at, revoke_reason"
)


async def history(conn: AsyncConnection, tenant_id: str) -> list[dict[str, Any]]:
    rows = await conn.execute(
        text(
            f"SELECT {_COLUMNS} FROM verify.unlimited_access WHERE tenant_id = :t ORDER BY granted_at DESC"
        ),
        {"t": uuid.UUID(tenant_id)},
    )
    return [dict(r._mapping) for r in rows]


async def open_row(conn: AsyncConnection, tenant_id: str) -> dict[str, Any] | None:
    """The row not yet taken away (it may have expired)."""
    r = (
        await conn.execute(
            text(
                f"SELECT {_COLUMNS} FROM verify.unlimited_access WHERE tenant_id = :t AND revoked_at IS NULL FOR UPDATE"
            ),
            {"t": uuid.UUID(tenant_id)},
        )
    ).first()
    return None if r is None else dict(r._mapping)


async def insert(
    conn: AsyncConnection,
    *,
    tenant_id: str,
    reason: str,
    granted_by: str,
    granted_at: datetime,
) -> None:
    await conn.execute(
        text(
            "INSERT INTO verify.unlimited_access (access_id, tenant_id, reason, granted_by, granted_at) VALUES (:i, :t, :r, :by, :at)"
        ),
        {
            "i": uuid7(),
            "t": uuid.UUID(tenant_id),
            "r": reason,
            "by": uuid.UUID(granted_by),
            "at": granted_at,
        },
    )


async def close(
    conn: AsyncConnection, access_id: Any, *, by: str, at: datetime, reason: str
) -> None:
    await conn.execute(
        text(
            "UPDATE verify.unlimited_access SET revoked_by = :by, revoked_at = :at, revoke_reason = :r WHERE access_id = :i AND revoked_at IS NULL"
        ),
        {"i": access_id, "by": uuid.UUID(by), "at": at, "r": reason},
    )
