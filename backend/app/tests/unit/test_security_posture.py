from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from zid_platform.modules.signals.infrastructure import signal_store


@pytest.mark.anyio
async def test_security_posture_counts_mfa_and_stale_streams() -> None:
    now = datetime(2026, 12, 2, 12, 0, 0, tzinfo=UTC)
    mfa_result = SimpleNamespace(
        first=lambda: SimpleNamespace(eligible=9, enrolled=8, service_accounts=2)
    )
    streams_result = SimpleNamespace(
        all=lambda: [
            SimpleNamespace(
                stream_id=uuid.UUID("11111111-1111-1111-1111-111111111111"),
                issuer="https://idp-fresh.example.com",
                direction="RECEIVER",
                status="ACTIVE",
                last_seen_at=now - timedelta(hours=1),
            ),
            SimpleNamespace(
                stream_id=uuid.UUID("22222222-2222-2222-2222-222222222222"),
                issuer="https://idp-missing.example.com",
                direction="RECEIVER",
                status="ACTIVE",
                last_seen_at=None,
            ),
        ]
    )
    conn = AsyncMock()
    conn.execute.side_effect = [mfa_result, streams_result]

    out = await signal_store.security_posture(conn, str(uuid.uuid4()), now=now)

    assert out == {
        "privileged_mfa": {"enrolled": 8, "eligible": 9, "service_accounts": 2},
        "telemetry": {
            "current": 1,
            "total": 2,
            "stale_sources": [
                {
                    "stream_id": "22222222-2222-2222-2222-222222222222",
                    "name": "https://idp-missing.example.com",
                    "direction": "RECEIVER",
                    "status": "ACTIVE",
                    "last_seen_at": None,
                }
            ],
        },
        "as_of": now.isoformat(),
    }
    assert conn.execute.await_count == 2
