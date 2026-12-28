"""The identity-verification price of each plan tier: read it, and change it (30 Nov 2026).

Essentials, Business and Advanced are each priced per completed verification with a monthly minimum (the month is charged the greater of the two). An operator changes a tier from the
console; the change is a NEW row, never an edit, and it applies to companies that choose the tier from then on and to the public price estimate. A company that already pays for a
tier keeps the price it signed. Enterprise has no price here: it is agreed per company. This is separate from the platform plan price book. Nothing here charges anyone.
"""

from __future__ import annotations

from decimal import ROUND_HALF_EVEN, Decimal, InvalidOperation
from typing import Any

from sqlalchemy.ext.asyncio import AsyncConnection

from zid_platform.modules.commercial.ports import MINOR_UNITS
from zid_platform.modules.verify_api.domain import people_prices as pp
from zid_platform.modules.verify_api.domain.model import PartnerError
from zid_platform.modules.verify_api.infrastructure import people_tier_store as db

TIERS = ("essentials", "business", "advanced")
LABEL = {"essentials": "Essentials", "business": "Business", "advanced": "Advanced"}
MAX_CHARGE = Decimal(100_000)  # a compliance check is 2,775 in Nigerian naira
MAX_MINIMUM = Decimal(1_000_000)
# the markets of the price directive and the one currency each is priced in (ZID-COM-PRC-001)
MARKETS = {
    "US": "USD",
    "UK": "GBP",
    "EU": "EUR",
    "IN": "INR",
    "CA": "CAD",
    "ZA": "ZAR",
    "KE": "KES",
    "NG": "NGN",
    "AU": "AUD",
    "SG": "SGD",
}
_RATE_PLACES = Decimal("0.000001")
_CENT = Decimal("0.01")


def _money(value: Any, what: str, *, places: Decimal, high: Decimal, positive: bool) -> Decimal:
    if value is None or isinstance(value, (bool, float)):
        raise PartnerError(
            "VALIDATION_FAILED", f"Give the {what} as a decimal string such as 1.25, never a float."
        )
    try:
        d = Decimal(str(value).strip())
    except InvalidOperation as e:
        raise PartnerError("VALIDATION_FAILED", f"The {what} is not a number.") from e
    if not d.is_finite() or d > high or d < 0 or (positive and d == 0):
        low = "above zero" if positive else "zero or more"
        raise PartnerError("VALIDATION_FAILED", f"The {what} must be {low} and at most {high}.")
    if d != d.quantize(places, rounding=ROUND_HALF_EVEN):
        raise PartnerError("VALIDATION_FAILED", f"The {what} has too many decimal places.")
    return d


def check(tier: str, body: dict[str, Any], *, default_currency: str) -> dict[str, Any]:
    """The cleaned price, or the first thing wrong with it."""
    if tier not in TIERS:
        raise PartnerError(
            "PLAN_UNKNOWN",
            "Choose Essentials, Business or Advanced. Enterprise is priced by agreement.",
        )
    currency = str(body.get("currency") or default_currency)
    if currency not in MINOR_UNITS:
        raise PartnerError(
            "VALIDATION_FAILED",
            "Choose a currency with a declared minor-unit rule: "
            + ", ".join(sorted(MINOR_UNITS))
            + ".",
        )
    charge = _money(
        body.get("charge"),
        "price per verification",
        places=_RATE_PLACES,
        high=MAX_CHARGE,
        positive=True,
    )
    minimum = _money(
        body.get("minimum_monthly"),
        "monthly minimum",
        places=_CENT,
        high=MAX_MINIMUM,
        positive=False,
    )
    note = body.get("note")
    return {
        "currency": currency,
        "charge": charge,
        "minimum_monthly": minimum,
        "note": (str(note).strip()[:500] or None) if note else None,
    }


def _view(r: dict[str, Any]) -> dict[str, Any]:
    return {
        "price_id": str(r["price_id"]),
        "tier": r["tier"],
        "market": r["market"],
        "name": LABEL.get(r["tier"], r["tier"]),
        "currency": r["currency"],
        "charge": format(r["charge"], "f"),
        "minimum_monthly": format(r["minimum_monthly"], "f"),
        "set_by": str(r["set_by"]) if r["set_by"] else None,
        "note": r["note"],
        "set_at": r["created_at"].isoformat(),
    }


async def table(conn: AsyncConnection, base: pp.Table) -> pp.Table:
    """The price table the public page and the estimate use: each tier's price in force, with the file's table only for what the database does not hold (and for Enterprise)."""
    rows = await db.current(conn)
    plans = dict(base.plans)
    currency = base.currency
    for tier, r in rows.items():
        plans[tier] = pp.Plan(
            tier, LABEL.get(tier, tier), Decimal(r["charge"]), Decimal(r["minimum_monthly"]), False
        )
        currency = r["currency"]
    status = "OPERATOR_SET" if any(r["set_by"] for r in rows.values()) else base.status
    version = "operator-set" if any(r["set_by"] for r in rows.values()) else base.version
    return pp.Table(version, status, currency, plans)


def check_market(market: str) -> str:
    if market not in MARKETS:
        raise PartnerError("VALIDATION_FAILED", "Choose a market: " + ", ".join(MARKETS) + ".")
    return market


async def view(conn: AsyncConnection, market: str = "US") -> dict[str, Any]:
    rows = await db.current(conn, check_market(market))
    return {
        "market": market,
        "markets": [{"market": m, "currency": c} for m, c in MARKETS.items()],
        "tiers": [_view(rows[t]) for t in TIERS if t in rows],
        "enterprise": {"tier": "enterprise", "name": "Enterprise", "custom": True},
        "history": [_view(r) for r in await db.history(conn, market=market, limit=30)],
        "note": "A change applies to companies that choose the tier from now on and to the public estimate. A company already paying for a tier keeps the price it signed.",
    }


async def set_price(
    conn: AsyncConnection, operator: str, tier: str, body: dict[str, Any]
) -> dict[str, Any]:
    market = check_market(str(body.get("market") or "US"))
    clean = check(tier, body, default_currency=MARKETS[market])
    if clean["currency"] != MARKETS[market]:
        raise PartnerError(
            "VALIDATION_FAILED", f"The {market} market is priced in {MARKETS[market]}."
        )
    made = await db.insert(conn, tier=tier, market=market, set_by=operator, **clean)
    return _view(made)
