"""Price a month from the directive's SKU lines (ZID-COM-PRC-001). Pure domain, no I/O, exact decimals.

The directive's formula, for a company on Essentials or Business:
    pre-tax month = max(monthly minimum, sum of eligible M usage) + A charges (+ an infrastructure option, billed on its own)
The minimum is a spend floor, never an added platform fee: usage is posted at its rated amount and the shortfall to the minimum is a separate line, so nothing is charged twice.
An infrastructure option (Starter or Professional) is a fee that includes a number of decisions; only the decisions above that number are charged, at the option's own excess price.
Standalone decision pricing (API-DEC, API-100K) is never added on top of an infrastructure option.

This estimates; it never charges. Amounts are rounded half-up to two decimals line by line, and the total is the sum of the lines.
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass
from decimal import ROUND_HALF_UP, Decimal

from zid_platform.modules.commercial.domain.family_rates import Rate

CENT = Decimal("0.01")
DECISION_SKUS = ("API-DEC", "API-100K")


class SkuRatingError(ValueError):
    def __init__(self, code: str, detail: str = "") -> None:
        super().__init__(f"{code}: {detail}" if detail else code)
        self.code = code
        self.detail = detail


@dataclass(frozen=True, slots=True)
class SkuCharge:
    sku: str
    kind: str  # USAGE_M | USAGE_A | FLOOR_SHORTFALL | INFRA_FEE | INFRA_EXCESS
    units: int
    unit_amount: Decimal
    amount: Decimal
    note: str


@dataclass(frozen=True, slots=True)
class SkuEstimate:
    currency: str
    lines: tuple[SkuCharge, ...]
    m_usage: Decimal
    floor: Decimal | None
    shortfall: Decimal
    a_total: Decimal
    infrastructure_total: Decimal
    total: Decimal


def _cents(x: Decimal) -> Decimal:
    return x.quantize(CENT, rounding=ROUND_HALF_UP)


def estimate(
    rates: Mapping[str, Rate],
    kinds: Mapping[str, str],
    *,
    volumes: Mapping[str, int],
    floor_sku: str | None = None,
    infrastructure: str | None = None,
    decisions: int = 0,
) -> SkuEstimate:
    """`rates` is the market's SKU lines by SKU id and `kinds` the catalogue's charge type of each SKU (M, A or FLOOR)."""
    if not rates:
        raise SkuRatingError("MARKET_NOT_PRICED", "no SKU is priced in this market")
    currency = next(iter(rates.values())).currency
    if isinstance(decisions, bool) or decisions < 0:
        raise SkuRatingError("VOLUME_INVALID", "decisions")
    if infrastructure and any(s in volumes for s in DECISION_SKUS):
        raise SkuRatingError(
            "DECISIONS_DOUBLE_COUNTED",
            "decisions are counted in the infrastructure option; remove API-DEC and API-100K",
        )
    lines: list[SkuCharge] = []
    m_total = Decimal(0)
    a_total = Decimal(0)
    for sku in sorted(volumes):
        qty = volumes[sku]
        if isinstance(qty, bool) or not isinstance(qty, int) or not 0 <= qty <= 1_000_000_000:
            raise SkuRatingError("VOLUME_INVALID", sku)
        rate = rates.get(sku)
        kind = kinds.get(sku)
        if rate is None or kind is None:
            raise SkuRatingError("SKU_NOT_PRICED", sku)
        if kind not in ("M", "A") or rate.minimum_model is not None:
            raise SkuRatingError("SKU_NOT_USAGE", sku)
        if qty == 0:
            continue
        amount = _cents(rate.unit_amount * qty)
        lines.append(
            SkuCharge(
                sku, f"USAGE_{kind}", qty, rate.unit_amount, amount, f"per {rate.charge_unit}"
            )
        )
        if kind == "M":
            m_total += amount
        else:
            a_total += amount
    floor: Decimal | None = None
    shortfall = Decimal(0)
    if floor_sku:
        fr = rates.get(floor_sku)
        if fr is None or fr.minimum_model != "FLOOR" or fr.minimum_amount is None:
            raise SkuRatingError("FLOOR_NOT_PRICED", floor_sku)
        floor = _cents(fr.minimum_amount)
        shortfall = max(Decimal(0), floor - m_total)
        if shortfall > 0:
            lines.append(
                SkuCharge(
                    floor_sku,
                    "FLOOR_SHORTFALL",
                    1,
                    shortfall,
                    shortfall,
                    "the minimum is a spend floor, not an extra fee",
                )
            )
    infra_total = Decimal(0)
    if infrastructure:
        ir = rates.get(infrastructure)
        if ir is None or ir.minimum_model != "PLATFORM_FEE" or ir.minimum_amount is None:
            raise SkuRatingError("INFRASTRUCTURE_NOT_PRICED", infrastructure)
        fee = _cents(ir.minimum_amount)
        lines.append(
            SkuCharge(
                infrastructure,
                "INFRA_FEE",
                1,
                fee,
                fee,
                f"{ir.included_units:,} decisions included",
            )
        )
        infra_total += fee
        excess = max(0, decisions - ir.included_units)
        if excess:
            amount = _cents(ir.unit_amount * excess)
            lines.append(
                SkuCharge(
                    infrastructure,
                    "INFRA_EXCESS",
                    excess,
                    ir.unit_amount,
                    amount,
                    "decisions above those included",
                )
            )
            infra_total += amount
    billed_usage = max(floor, m_total) if floor is not None else m_total
    total = _cents(billed_usage + a_total + infra_total)
    return SkuEstimate(
        currency, tuple(lines), m_total, floor, shortfall, a_total, infra_total, total
    )
