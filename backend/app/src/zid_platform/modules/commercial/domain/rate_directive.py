"""The price directive as rate lines (ZID-COM-PRC-001 V1.0, 18 December 2026, pages 5 to 11). Pure.

The directive prices 36 SKUs, in 16 service families, in ten markets. This turns its two staged data files (`sku-catalogue.yaml`, `price-book-2026-12.yaml`) into the lines of a family rate
card, one line per SKU and market, so the same card, the same three signatures and the same immutability rules carry them. Nothing is invented: an amount is read from the file exactly as
printed, a SKU with no amount in a market gets no line (a quote-only service is a missing line, never a zero), and a market the file does not name is refused.

How a SKU becomes a line:
- a metered or additive SKU (charge type M or A) is the amount per unit;
- a monthly minimum (PLAN-ESS, PLAN-BUS, charge type FLOOR) is a spend FLOOR: the charge is the greater of the minimum and the usage ("a minimum spend floor, NOT an additional platform fee");
- an infrastructure option (INFRA-START, INFRA-PRO) is a PLATFORM_FEE with its included decisions, and its overage SKU's amount per decision above them.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from decimal import Decimal, InvalidOperation
from typing import Any

from zid_platform.modules.commercial.domain.family_rates import Rate

PLAN_FAMILY = "PLAN"  # the minimum spend floors carry no service family in the catalogue
PERIOD = "MONTHLY"
SOURCE = "ZID-COM-PRC-001 V1.0, 18 December 2026, pages 5 to 8"


class DirectiveError(ValueError):
    def __init__(self, code: str, detail: str = "") -> None:
        super().__init__(f"{code}: {detail}" if detail else code)
        self.code = code
        self.detail = detail


@dataclass(frozen=True, slots=True)
class SkuInfo:
    sku: str
    family: str
    label: str
    unit: str
    charge_type: str  # M | A | FLOOR
    covers: str
    included_units: int = 0  # an infrastructure option's included decisions
    overage_sku: str | None = None


@dataclass(frozen=True, slots=True)
class Market:
    market: str
    currency: str


def _amount(value: object, where: str) -> Decimal:
    try:
        d = Decimal(str(value))
    except InvalidOperation as e:
        raise DirectiveError("AMOUNT_INVALID", where) from e
    if not d.is_finite() or d <= 0:
        raise DirectiveError("AMOUNT_NOT_POSITIVE", where)
    return d


def parse_skus(catalogue: Mapping[str, Any]) -> dict[str, SkuInfo]:
    infra = catalogue.get("infrastructure") or {}
    out: dict[str, SkuInfo] = {}
    for item in catalogue.get("skus") or []:
        sku = str(item["id"])
        charge = str(item["charge_type"])
        if charge not in ("M", "A", "FLOOR"):
            raise DirectiveError("CHARGE_TYPE_UNKNOWN", f"{sku}={charge}")
        if sku in out:
            raise DirectiveError("SKU_DUPLICATE", sku)
        opt = infra.get(sku) or {}
        out[sku] = SkuInfo(
            sku=sku, family=str(item.get("family") or PLAN_FAMILY), label=str(item["label"]), unit=str(item["unit"]), charge_type=charge,
            covers=str(item.get("covers") or ""), included_units=int(opt.get("included_decisions", 0)), overage_sku=opt.get("overage_sku"),
        )  # fmt: skip
    if not out:
        raise DirectiveError("CATALOGUE_EMPTY")
    return out


def parse_markets(book: Mapping[str, Any]) -> dict[str, Market]:
    raw = book.get("markets") or {}
    return {str(m): Market(str(m), str(v["currency"])) for m, v in raw.items()}


def lines_for(
    skus: Mapping[str, SkuInfo], book: Mapping[str, Any], markets: Sequence[str] | None = None
) -> list[tuple[Rate, str]]:
    """The rate lines for `markets` (every market of the file when None), each with its source reference, in a stable order."""
    known = parse_markets(book)
    wanted = list(markets) if markets else list(known)
    for m in wanted:
        if m not in known:
            raise DirectiveError("MARKET_UNKNOWN", m)
    prices = book.get("prices") or {}
    out: list[tuple[Rate, str]] = []
    for m in wanted:
        row = prices.get(m) or {}
        cur = known[m].currency
        for sku, info in skus.items():
            if sku not in row:
                continue  # quote only in this market: no line, never a zero
            amount = _amount(row[sku], f"{m} {sku}")
            if info.charge_type == "FLOOR":
                rate = _line(
                    info, m, cur, included=0, unit_amount=Decimal(0), minimum=amount, model="FLOOR"
                )
            elif info.overage_sku:
                if info.overage_sku not in row:
                    raise DirectiveError(
                        "OVERAGE_PRICE_MISSING", f"{m} {sku} needs {info.overage_sku}"
                    )
                over = _amount(row[info.overage_sku], f"{m} {info.overage_sku}")
                rate = _line(
                    info,
                    m,
                    cur,
                    included=info.included_units,
                    unit_amount=over,
                    minimum=amount,
                    model="PLATFORM_FEE",
                )
            else:
                rate = _line(info, m, cur, included=0, unit_amount=amount, minimum=None, model=None)
            out.append((rate, SOURCE))
    return out


def _line(
    info: SkuInfo,
    market: str,
    currency: str,
    *,
    included: int,
    unit_amount: Decimal,
    minimum: Decimal | None,
    model: str | None,
) -> Rate:
    return Rate(
        family=info.family, country=market, period=PERIOD, currency=currency, charge_unit=info.unit, included_units=included,
        unit_amount=unit_amount, minimum_amount=minimum, minimum_model=model, sku=info.sku,
    )  # fmt: skip


# The directive prices ten markets. A payer's country is one of them, or belongs to the EU market, or has none (then it is quote only: nothing is inferred from a locale).
EU_COUNTRIES = frozenset(
    [
        "AT",
        "BE",
        "BG",
        "HR",
        "CY",
        "CZ",
        "DK",
        "EE",
        "FI",
        "FR",
        "DE",
        "GR",
        "HU",
        "IE",
        "IT",
        "LV",
        "LT",
        "LU",
        "MT",
        "NL",
        "PL",
        "PT",
        "RO",
        "SK",
        "SI",
        "ES",
        "SE",
    ]
)
OWN_MARKETS = frozenset(["US", "IN", "CA", "ZA", "KE", "NG", "AU", "SG"])


def market_of(country: str | None) -> str | None:
    """The directive market for a payer's two-letter country, or None when the directive prices no market for it."""
    c = (country or "").strip().upper()
    if c in OWN_MARKETS:
        return c
    if c in ("GB", "UK"):
        return "UK"
    if c in EU_COUNTRIES or c == "EU":
        return "EU"
    return None
