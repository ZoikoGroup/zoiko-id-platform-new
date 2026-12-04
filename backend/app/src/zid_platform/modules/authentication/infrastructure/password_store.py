"""authn.password_credential: one row per principal, tenant-scoped (row-level security). Never holds a password, only its scrypt hash.

The runtime role cannot delete rows, so removing a password clears the hash instead (NULL = no password set)."""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import datetime

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncConnection


@dataclass(frozen=True, slots=True)
class PasswordCredential:
    principal_id: str
    password_hash: str | None
    failed_attempts: int
    locked_until: datetime | None


async def get(
    conn: AsyncConnection, tenant_id: str, principal_id: str, *, lock: bool = False
) -> PasswordCredential | None:
    """`lock=True` serialises two sign-in attempts for the same person, so the failed-attempt count cannot be raced past."""
    row = (
        await conn.execute(
            text(
                "SELECT principal_id, password_hash, failed_attempts, locked_until "
                "FROM authn.password_credential WHERE tenant_id = :t AND principal_id = :p"
                + (" FOR UPDATE" if lock else "")
            ),
            {"t": uuid.UUID(tenant_id), "p": uuid.UUID(principal_id)},
        )
    ).first()
    if row is None:
        return None
    return PasswordCredential(
        str(row.principal_id), row.password_hash, int(row.failed_attempts), row.locked_until
    )


async def set_hash(
    conn: AsyncConnection, tenant_id: str, principal_id: str, password_hash: str, now: datetime
) -> None:
    await conn.execute(
        text(
            "INSERT INTO authn.password_credential (tenant_id, principal_id, password_hash, created_at, updated_at) "
            "VALUES (:t, :p, :h, :n, :n) "
            "ON CONFLICT (tenant_id, principal_id) DO UPDATE SET password_hash = :h, failed_attempts = 0, "
            "locked_until = NULL, updated_at = :n"
        ),
        {"t": uuid.UUID(tenant_id), "p": uuid.UUID(principal_id), "h": password_hash, "n": now},
    )


async def clear(conn: AsyncConnection, tenant_id: str, principal_id: str, now: datetime) -> bool:
    r = await conn.execute(
        text(
            "UPDATE authn.password_credential SET password_hash = NULL, failed_attempts = 0, locked_until = NULL, "
            "updated_at = :n WHERE tenant_id = :t AND principal_id = :p AND password_hash IS NOT NULL"
        ),
        {"t": uuid.UUID(tenant_id), "p": uuid.UUID(principal_id), "n": now},
    )
    return bool(r.rowcount)


async def set_attempts(
    conn: AsyncConnection,
    tenant_id: str,
    principal_id: str,
    failed_attempts: int,
    locked_until: datetime | None,
    now: datetime,
) -> None:
    await conn.execute(
        text(
            "UPDATE authn.password_credential SET failed_attempts = :f, locked_until = :l, updated_at = :n "
            "WHERE tenant_id = :t AND principal_id = :p"
        ),
        {
            "t": uuid.UUID(tenant_id),
            "p": uuid.UUID(principal_id),
            "f": failed_attempts,
            "l": locked_until,
            "n": now,
        },
    )
