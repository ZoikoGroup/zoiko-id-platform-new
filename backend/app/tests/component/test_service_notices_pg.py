"""Problems an operator reports with "show a notice" reach users, turn into "solved" when resolved, and drop off a day later; nothing else leaves."""

from __future__ import annotations

import asyncio
import uuid
from datetime import UTC, datetime, timedelta

from sqlalchemy import text
from sqlalchemy.ext.asyncio import create_async_engine
from zid_platform.modules.operations.infrastructure import store
from zid_platform.modules.operations.ports import service_notices


def test_notice_lifecycle(owner_url: str) -> None:
    async def run() -> None:
        engine = create_async_engine(owner_url)
        now = datetime.now(UTC)
        actor = str(uuid.uuid4())
        async with engine.connect() as conn:
            tx = await conn.begin()

            async def declare(
                title: str,
                *,
                security: bool = False,
                notice: bool = True,
                cells: tuple[str, ...] = (),
            ) -> str:
                i = await store.insert_incident(
                    conn,
                    {
                        "title": title,
                        "severity": "SEV3",
                        "security": security,
                        "services": [],
                        "cells": cells,
                        "roles": {},
                        "actor": actor,
                    },
                )
                await store.append_entry(
                    conn,
                    i.incident_id,
                    kind="COMMUNICATION",
                    actor=actor,
                    note=title,
                    data={"notice": True} if notice else {},
                )
                return i.incident_id

            await conn.execute(
                text(
                    "UPDATE platform.incident SET resolved_at = now() - interval '10 days' WHERE resolved_at IS NULL"
                )
            )
            shown = await declare("Sign-in is slow today")
            hidden = {
                await declare("Security matter", security=True),
                await declare("Internal update only", notice=False),
                await declare("Another cell", cells=("eu-9",)),
            }

            items = await service_notices(conn, cell_id="uk-1", now=now)
            assert [(n["id"], n["message"], n["solved"]) for n in items] == [
                (shown, "Sign-in is slow today", False)
            ]
            assert not hidden & {n["id"] for n in items}

            await store.update_incident(
                conn, shown, status="CLOSED", resolved_at=now, closed_at=now
            )
            items = await service_notices(conn, cell_id="uk-1", now=now)
            assert [(n["id"], n["solved"]) for n in items] == [(shown, True)]

            assert await service_notices(conn, cell_id="uk-1", now=now + timedelta(hours=25)) == []
            await tx.rollback()
        await engine.dispose()

    asyncio.run(run())
