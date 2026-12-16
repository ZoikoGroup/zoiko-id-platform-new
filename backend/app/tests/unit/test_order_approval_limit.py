"""CR-195: approving a purchase order is held to the member's own approval limit, as bills and payment batches are.

The order is read and moved through fakes: what is checked here is that the limit is asked about the order's own amount and currency, that a refusal leaves the order alone,
and that only approving is limited (rejecting a purchase is never a spend).
"""

from __future__ import annotations

import asyncio
from decimal import Decimal
from typing import Any

import pytest
from zid_platform.modules.machine.application import payables_orders as orders
from zid_platform.modules.machine.domain.payables import PayablesError

ORDER = {
    "request_id": "r1",
    "version": 1,
    "status": "REQUESTED",
    "requested_by": "alice",
    "amount": "900.00",
    "currency": "EUR",
}


@pytest.fixture
def moved(monkeypatch: pytest.MonkeyPatch) -> list[str]:
    seen: list[str] = []

    async def get_order(conn: Any, request_id: str) -> dict[str, Any]:
        return dict(ORDER)

    async def move(conn: Any, tenant_id: str, o: Any, target: Any, **kw: Any) -> None:
        seen.append(target.value)

    monkeypatch.setattr(orders.store, "get_order", get_order)

    async def audit(*a: Any, **k: Any) -> None:
        return None

    monkeypatch.setattr(orders, "_move", move)

    async def detail(conn: Any, request_id: str) -> dict[str, Any]:
        return {}

    monkeypatch.setattr(orders, "_audit", audit)
    monkeypatch.setattr(orders, "order_detail", detail)
    return seen


def _run(action: str, limit_check: Any) -> None:
    asyncio.run(
        orders.order_action(
            None,
            "t",
            "r1",
            action,
            {"reason": "ok"},
            by="bob",
            decision_id=None,
            limit_check=limit_check,
        )
    )  # type: ignore[arg-type]


def test_an_order_above_the_members_limit_is_refused_and_left_as_it_was(moved: list[str]) -> None:
    asked: list[tuple[Decimal, str]] = []

    async def check(amount: Decimal, currency: str) -> str | None:
        asked.append((amount, currency))
        return "APPROVAL_LIMIT_EXCEEDED"

    with pytest.raises(PayablesError) as e:
        _run("approve", check)
    assert (
        e.value.code == "APPROVAL_LIMIT_EXCEEDED"
        and asked == [(Decimal("900.00"), "EUR")]
        and moved == []
    )


def test_an_order_inside_the_limit_is_approved(moved: list[str]) -> None:
    async def check(amount: Decimal, currency: str) -> str | None:
        return None

    _run("approve", check)
    assert moved == ["APPROVED"]


def test_rejecting_an_order_is_never_limited(moved: list[str]) -> None:
    async def check(amount: Decimal, currency: str) -> str | None:
        raise AssertionError("a rejection spends nothing")

    _run("reject", check)
    assert moved == ["REJECTED"]
