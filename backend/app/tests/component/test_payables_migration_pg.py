"""CR-190 migrations over a database that already holds bills and purchase requests of more than one company.

What these hold: the backfill reaches every company's rows although the table forces row-level security, and puts that back afterwards; the same
supplier written differently gets one key (in any script); every old bill gets its history; and the downgrade keeps the bills the old table can hold.
"""

from __future__ import annotations

import asyncio
import uuid
from datetime import UTC, datetime

from alembic import command
from conftest import ADMIN_URL, SCHEMAS_SQL
from sqlalchemy import text
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import create_async_engine
from zid_platform.migrations import config_for, split_sql, streams_with_revisions, upgrade


def test_the_payables_migrations_backfill_every_companys_rows_and_keep_row_level_security() -> None:
    assert ADMIN_URL
    db = f"zid_payables_mig_{uuid.uuid4().hex[:8]}"
    admin = make_url(ADMIN_URL)
    url = admin.set(database=db).render_as_string(hide_password=False)

    async def run(
        target: str, *statements: str, params: dict[str, object] | None = None
    ) -> list[tuple[object, ...]]:
        eng = create_async_engine(target, isolation_level="AUTOCOMMIT")
        out: list[tuple[object, ...]] = []
        async with eng.connect() as c:
            for s in statements:
                r = await c.execute(text(s), params or {})
                if r.returns_rows:
                    out = [tuple(x) for x in r.all()]
        await eng.dispose()
        return out

    async def owner(
        *statements: str, params: dict[str, object] | None = None
    ) -> list[tuple[object, ...]]:
        return await run(url, *statements, params=params)

    asyncio.run(run(admin.render_as_string(hide_password=False), f'CREATE DATABASE "{db}"'))
    try:

        async def schemas() -> None:
            eng = create_async_engine(url, isolation_level="AUTOCOMMIT")
            async with eng.connect() as c:
                for s in split_sql(SCHEMAS_SQL.read_text(encoding="utf-8")):
                    await c.exec_driver_sql(s)
            await eng.dispose()

        asyncio.run(schemas())
        upgrade(url, [s for s in streams_with_revisions() if s != "machine"])
        upgrade(url, ["machine"], "machine_0018")

        t1, t2, person, agent, action = (uuid.uuid4() for _ in range(5))
        now = datetime.now(UTC)
        rows = [
            (t1, "ACME Limited", "INV-1001", "PENDING", None),
            (t1, "Acme Ltd.", "inv 1002", "APPROVED", action),
            (t2, "शर्मा ट्रेडर्स Pvt Ltd", "ST/2026/0042", "PENDING", None),
        ]
        for tenant, vendor, ref, status, act in rows:
            asyncio.run(
                owner(
                    "INSERT INTO agent.payable_bill (bill_id, tenant_id, vendor, reference, amount, currency, status, created_by, approved_by, "
                    "approved_action_id, approved_at) VALUES (:b, :t, :v, :r, 10.00, 'EUR', :s, :p, :ab, :aa, :at)",
                    params={
                        "b": uuid.uuid4(),
                        "t": tenant,
                        "v": vendor,
                        "r": ref,
                        "s": status,
                        "p": person,
                        "ab": agent if act else None,
                        "aa": act,
                        "at": now if act else None,
                    },
                )
            )
        asyncio.run(
            owner(
                "INSERT INTO agent.purchase_request (request_id, tenant_id, vendor, description, amount, currency, requested_by, action_id) "
                "VALUES (:r, :t, 'Acme', 'Chairs', 100.00, 'EUR', :a, :x)",
                params={"r": uuid.uuid4(), "t": t2, "a": agent, "x": uuid.uuid4()},
            )
        )

        upgrade(url, ["machine"])

        keys = asyncio.run(
            owner(
                "SELECT vendor_key, reference_key, approved_by_type FROM agent.payable_bill ORDER BY reference_key"
            )
        )
        assert keys == [
            ("acme", "INV1001", None),
            ("acme", "INV1002", "AGENT"),
            ("शर्मा ट्रेडर्स", "ST20260042", None),
        ], keys
        events = asyncio.run(
            owner(
                "SELECT event, count(*) FROM agent.payable_bill_event GROUP BY event ORDER BY event"
            )
        )
        assert events == [("ADDED", 3), ("APPROVED", 1)], events
        forced = asyncio.run(
            owner(
                "SELECT relname, relforcerowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace "
                "WHERE n.nspname = 'agent' AND relname IN ('payable_bill', 'purchase_request', 'supplier', 'payment_batch', 'payable_bill_event') "
                "ORDER BY relname"
            )
        )
        assert all(f for _, f in forced) and len(forced) == 5, forced
        orders = asyncio.run(owner("SELECT status, requested_by_type FROM agent.purchase_request"))
        assert orders == [("REQUESTED", "AGENT")]

        # a bill a person approved after the upgrade is sent back to PENDING by the downgrade, never lost and never a failed downgrade
        asyncio.run(
            owner(
                "UPDATE agent.payable_bill SET status = 'APPROVED', approved_by = :p, approved_at = now(), approved_by_type = 'HUMAN' WHERE reference = 'INV-1001'",
                params={"p": person},
            )
        )
        command.downgrade(config_for("machine", url), "machine_0018")
        after = asyncio.run(
            owner("SELECT reference, status FROM agent.payable_bill ORDER BY upper(reference)")
        )
        assert set(after) == {
            ("INV-1001", "PENDING"),
            ("inv 1002", "APPROVED"),
            ("ST/2026/0042", "PENDING"),
        }, after
        assert asyncio.run(
            owner("SELECT relforcerowsecurity FROM pg_class WHERE relname = 'payable_bill'")
        ) == [(True,)]
    finally:
        asyncio.run(
            run(admin.render_as_string(hide_password=False), f'DROP DATABASE "{db}" WITH (FORCE)')
        )
