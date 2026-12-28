"""A company's month by the directive's formula, from what it used and the live rate card (ZID-COM-PRC-001).

A statement is not an invoice. The directive says no invoice may be started from the proposal alone until Finance has verified it, so this reads usage and prices and answers; it posts nothing,
charges nothing and sends nothing. With an infrastructure option chosen, the decisions are the units recorded under API-DEC and API-100K (they are the option's own quota, not an extra charge).
"""

from __future__ import annotations

from collections.abc import Mapping
from datetime import UTC, datetime
from typing import Any

from sqlalchemy.ext.asyncio import AsyncConnection

from zid_platform.modules.commercial.domain import sku_meters, sku_rating
from zid_platform.modules.commercial.infrastructure import (
    billable_store,
    family_rate_store,
    sku_usage_store,
)
from zid_platform.modules.commercial.infrastructure.rate_directive_config import directive_skus

FLOOR_OF = {"ESSENTIALS": "PLAN-ESS", "BUSINESS": "PLAN-BUS"}


class StatementError(ValueError):
    def __init__(self, code: str, detail: str = "") -> None:
        super().__init__(code)
        self.code = code
        self.detail = detail or code.replace("_", " ").capitalize() + "."


def month_window(month: str) -> tuple[datetime, datetime]:
    try:
        y, m = (int(x) for x in month.split("-"))
        start = datetime(y, m, 1, tzinfo=UTC)
    except (ValueError, TypeError) as e:
        raise StatementError("MONTH_INVALID", "A month is written 2026-12.") from e
    end = datetime(y + (m == 12), 1 if m == 12 else m + 1, 1, tzinfo=UTC)
    return start, end


async def statement(
    conn: AsyncConnection,
    *,
    tenant_id: str,
    month: str,
    market: str,
    plan: str | None,
    infrastructure: str | None,
    extra_usage: Mapping[str, int] | None = None,
    now: datetime | None = None,
) -> dict[str, Any]:
    now = now or datetime.now(UTC)
    start, end = month_window(month)
    card, lines = await family_rate_store.sku_rates(conn, now)
    rates = {r.sku: r for r in lines if r.country == market and r.period == "MONTHLY"}
    if not rates:
        raise StatementError(
            "MARKET_NOT_PRICED",
            "No price is live for this market, so this month cannot be worked out.",
        )
    used = await sku_usage_store.totals(conn, tenant_id=tenant_id, start=start, end=end)
    # what the products already record as billable events, where an event is exactly one SKU (see sku_meters)
    for sku, n in sku_meters.usage_by_sku(
        await billable_store.tenant_meter_units(conn, tenant_id, start.date())
    ).items():
        used[sku] = used.get(sku, 0) + n
    for sku, n in (
        extra_usage or {}
    ).items():  # counted by their own module, e.g. the agents running now (DELEG-AGT)
        if n > 0:
            used[sku] = used.get(sku, 0) + n
    decisions = 0
    if infrastructure:
        decisions = sum(used.pop(s, 0) for s in sku_rating.DECISION_SKUS)
    kinds = {k: v.charge_type for k, v in directive_skus().items()}
    try:
        est = sku_rating.estimate(
            rates,
            kinds,
            volumes=used,
            floor_sku=FLOOR_OF.get(plan or ""),
            infrastructure=infrastructure,
            decisions=decisions,
        )
    except sku_rating.SkuRatingError as e:
        raise StatementError(e.code, e.detail) from e
    return {
        "status": "STATEMENT",
        "invoiced": False,
        "month": month,
        "market": market,
        "currency": est.currency,
        "rate_card_version": card["version"] if card else None,
        "usage": {**used, **({"decisions": decisions} if infrastructure else {})},
        "lines": [
            {
                "sku": x.sku,
                "kind": x.kind,
                "units": x.units,
                "unit_amount": str(x.unit_amount),
                "amount": str(x.amount),
                "note": x.note,
            }
            for x in est.lines
        ],
        "m_usage": str(est.m_usage),
        "floor": str(est.floor) if est.floor is not None else None,
        "shortfall": str(est.shortfall),
        "additive": str(est.a_total),
        "infrastructure": str(est.infrastructure_total),
        "total": str(est.total),
        "note": "A statement of the month before tax. It is not an invoice: nothing is charged or sent until Finance has verified the directive's prices and invoicing is switched on.",
    }
