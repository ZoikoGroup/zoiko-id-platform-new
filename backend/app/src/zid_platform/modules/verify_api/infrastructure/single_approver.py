"""Tell the database, for this transaction only, that the deployment has chosen single-approver mode (ZID_VERIFY_SINGLE_APPROVER).

The go-live request, a price and a production-credential approval each have a table rule that the person who decides is not the person who asked (migration verify_api_0019). The rule yields only when the
transaction says `app.verify_single_approver = 'on'`. This sets it, and only when the application's own setting is on: with the setting off nothing is set and the table refuses as it always did.
"""

from __future__ import annotations

import os

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncConnection

from zid_platform import single_operator


def enabled() -> bool:
    """The deployment's choice (ZID_VERIFY_SINGLE_APPROVER), read on each call so a restart is enough to change it. Always on when one operator runs the operator plane."""
    if single_operator.enabled():
        return True
    return os.environ.get("ZID_VERIFY_SINGLE_APPROVER", "").strip().lower() in {
        "on",
        "true",
        "1",
        "yes",
    }


async def apply(conn: AsyncConnection, on: bool) -> None:
    if on:
        await conn.execute(text("SELECT set_config('app.verify_single_approver', 'on', true)"))
