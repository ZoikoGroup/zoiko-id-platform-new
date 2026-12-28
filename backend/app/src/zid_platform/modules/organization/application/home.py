"""The company's own name and country, as recorded when it signed up, so it is never asked for them again."""

from __future__ import annotations

import re
import uuid

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncConnection


async def home_company(conn: AsyncConnection, tenant_id: str) -> tuple[str | None, str | None]:
    """(legal name, two-letter country) of the company's first organization record; None for what is not recorded. The caller's transaction is the company's own."""
    row = (
        await conn.execute(
            text(
                "SELECT legal_name, jurisdiction FROM org.organization WHERE tenant_id = :t ORDER BY valid_from, organization_id LIMIT 1"
            ),
            {"t": uuid.UUID(tenant_id)},
        )
    ).one_or_none()
    if row is None:
        return None, None
    country = (
        str(row.jurisdiction or "").strip().upper()[:2]
    )  # a state such as US-DE is billed as its country
    return row.legal_name, country if re.fullmatch(r"[A-Z]{2}", country) else None
