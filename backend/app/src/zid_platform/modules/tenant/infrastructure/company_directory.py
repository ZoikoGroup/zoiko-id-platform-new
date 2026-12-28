"""The list of companies, for the operator plane (CR-210). Reads `platform.tenant` only, under the read-only directory scope migration tenant_0020 allows."""

from __future__ import annotations

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncConnection


async def company_directory(conn: AsyncConnection) -> list[tuple[str, str]]:
    """(tenant_id, display name) of every company that is not closed, by name."""
    await conn.execute(text("SELECT set_config('app.tenant_directory_scope', 'operator', true)"))
    try:
        rows = (
            await conn.execute(
                text(
                    "SELECT tenant_id, display_name FROM platform.tenant WHERE status <> 'CLOSED' ORDER BY display_name"
                )
            )
        ).all()
    finally:
        await conn.execute(text("SELECT set_config('app.tenant_directory_scope', '', true)"))
    return [(str(r.tenant_id), str(r.display_name)) for r in rows]
