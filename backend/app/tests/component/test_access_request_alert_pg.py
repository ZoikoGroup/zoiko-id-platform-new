"""A member's request for approval rights shows the Owner a task on the website, and answering the request closes it.

The event raises one alert (a task, linking to the Team page); asking again folds into it; answering or withdrawing the request resolves it, and resolving twice changes nothing.
"""

from __future__ import annotations

import asyncio
import uuid
from datetime import UTC, datetime

from conftest import ctx, engine
from onboarding_fixture import onboard
from sqlalchemy import text
from zid_db import tenant_transaction
from zid_outbox import CloudEvent
from zid_platform.modules.notification.ports import (
    alert_from_event,
    resolve_access_request_alert,
)


def uid() -> str:
    return str(uuid.uuid4())


def _event(tenant: str, request_id: str) -> CloudEvent:
    return CloudEvent(
        id=uid(),
        type="com.zoiko.id.authority.access_request.created.v1",
        source="urn:zoiko:id:test",
        subject=f"access_request/{request_id}",
        time=datetime.now(UTC),
        tenantid=tenant,
        cellid="uk-1",
        aggregatetype="access_request",
        aggregateid=request_id,
        aggregateversion=1,
        data={"actions": ["invoice.approve"], "amount": "4000", "currency": "USD"},
        correlationid="c1",
    )


def test_the_owner_sees_a_task_until_the_request_is_answered(rt_url: str) -> None:
    o = onboard(rt_url)
    tenant, request_id = o.tenant, uid()

    async def rows(c) -> list[tuple[str, bool, str]]:  # type: ignore[no-untyped-def]
        got = await c.execute(
            text(
                "SELECT title, is_task, state FROM platform.notification_request WHERE kind = 'authority.access_request.created' AND tenant_id = :t AND correlation_key LIKE :k"
            ),
            {"t": uuid.UUID(tenant), "k": f"%{request_id}"},
        )
        return [(r.title, r.is_task, r.state) for r in got]

    async def run() -> None:
        now = datetime.now(UTC)
        async with engine(rt_url) as eng, tenant_transaction(eng, ctx(tenant)) as c:
            assert await alert_from_event(c, _event(tenant, request_id), now=now) is not None
            await alert_from_event(
                c, _event(tenant, request_id), now=now
            )  # asking again folds into the same task
            assert await rows(c) == [("A member is asking for approval rights", True, "OPEN")]
            assert (
                await resolve_access_request_alert(c, tenant, request_id, actor=o.owner, now=now)
                == 1
            )
            assert [s for *_, s in await rows(c)] == ["RESOLVED"]
            assert (
                await resolve_access_request_alert(c, tenant, request_id, actor=o.owner, now=now)
                == 0
            )  # nothing more to close
            assert (
                await resolve_access_request_alert(c, tenant, uid(), actor=o.owner, now=now) == 0
            )  # another request's task is untouched

    asyncio.run(run())
