"""authn.operator_login: the sign-in email and password hash an Operator Console user has set for themself.

One row per operator principal, tenant-scoped (row-level security). Only a scrypt hash is kept, never the password. A row replaces the
login configured for that principal at deployment (see application/operator_login.py)."""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import datetime

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncConnection


@dataclass(frozen=True, slots=True)
class OperatorLogin:
    principal_id: str
    email: str
    password_hash: str
    updated_at: datetime


def _row(row: object) -> OperatorLogin:
    m = row._mapping  # type: ignore[attr-defined]
    return OperatorLogin(str(m["principal_id"]), m["email"], m["password_hash"], m["updated_at"])


async def by_email(conn: AsyncConnection, tenant_id: str, email: str) -> OperatorLogin | None:
    row = (
        await conn.execute(
            text(
                "SELECT principal_id, email, password_hash, updated_at FROM authn.operator_login "
                "WHERE tenant_id = :t AND email = :e"
            ),
            {"t": uuid.UUID(tenant_id), "e": email},
        )
    ).first()
    return _row(row) if row else None


async def by_principal(
    conn: AsyncConnection, tenant_id: str, principal_id: str, *, lock: bool = False
) -> OperatorLogin | None:
    row = (
        await conn.execute(
            text(
                "SELECT principal_id, email, password_hash, updated_at FROM authn.operator_login "
                "WHERE tenant_id = :t AND principal_id = :p" + (" FOR UPDATE" if lock else "")
            ),
            {"t": uuid.UUID(tenant_id), "p": uuid.UUID(principal_id)},
        )
    ).first()
    return _row(row) if row else None


async def save(
    conn: AsyncConnection,
    tenant_id: str,
    principal_id: str,
    email: str,
    password_hash: str,
    now: datetime,
) -> None:
    await conn.execute(
        text(
            "INSERT INTO authn.operator_login (tenant_id, principal_id, email, password_hash, created_at, updated_at) "
            "VALUES (:t, :p, :e, :h, :n, :n) "
            "ON CONFLICT (tenant_id, principal_id) DO UPDATE SET email = :e, password_hash = :h, updated_at = :n"
        ),
        {
            "t": uuid.UUID(tenant_id),
            "p": uuid.UUID(principal_id),
            "e": email,
            "h": password_hash,
            "n": now,
        },
    )
