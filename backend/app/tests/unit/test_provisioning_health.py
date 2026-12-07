from __future__ import annotations

import uuid
from datetime import UTC, datetime
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from zid_platform.modules.provisioning.api.scim import _source_view
from zid_platform.modules.provisioning.infrastructure import scim_store


def test_source_view_emits_last_request_at() -> None:
    src = scim_store.Source(
        source_id="src-1",
        tenant_id="t-1",
        client_id="client-1",
        display_name="Okta Inbound",
        status="ACTIVE",
    )
    without_ts = _source_view(src)
    assert without_ts == {
        "source_id": "src-1",
        "client_id": "client-1",
        "display_name": "Okta Inbound",
        "status": "ACTIVE",
        "last_request_at": None,
    }

    ts = datetime(2026, 12, 2, 11, 30, 0, tzinfo=UTC)
    with_ts = _source_view(src, ts)
    assert with_ts["last_request_at"] == ts.isoformat()


@pytest.mark.anyio
async def test_lifecycle_health_returns_integer_metrics() -> None:
    fake_row = SimpleNamespace(
        accepted=12,
        pending_propagation=2,
        unresolved_drift=1,
        revocation_overdue=0,
    )
    fake_result = SimpleNamespace(first=lambda: fake_row)
    conn = AsyncMock()
    conn.execute.return_value = fake_result

    metrics = await scim_store.lifecycle_health(conn, str(uuid.uuid4()))
    assert metrics == {
        "accepted": 12,
        "pending_propagation": 2,
        "unresolved_drift": 1,
        "revocation_overdue": 0,
    }
    conn.execute.assert_awaited_once()
