"""The operator's tax register: the rate an operator entered for a buyer's billing country, used by every charge (identity verification, platform plan fees and invoices).

A country with no rate has no answer here; it is never taken as zero. A rate of 0 means "charge no tax", said on purpose. Prices are net: the tax is added on top.
"""

from __future__ import annotations

import re
import uuid
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation
from typing import Any

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncConnection

from zid_platform.modules.commercial.application.change_log import log_change

_CENT = Decimal("0.01")


class TaxRateError(ValueError):
    def __init__(self, code: str, detail: str) -> None:
        super().__init__(code)
        self.code = code
        self.detail = detail


def country_code(country: str | None) -> str:
    """One spelling for a country, whoever typed it (the United Kingdom is GB)."""
    code = (country or "").strip().upper()
    return "GB" if code == "UK" else code


async def current(conn: AsyncConnection) -> list[dict[str, Any]]:
    """The rate in force for each country that has one."""
    rows = (
        await conn.execute(
            text(
                "SELECT DISTINCT ON (country) country, tax_name, percent, created_at FROM commercial.tax_rate ORDER BY country, created_at DESC, rate_id DESC"
            )
        )
    ).all()
    return [
        {
            "country": r.country,
            "tax_name": r.tax_name,
            "percent": format(r.percent.normalize(), "f"),
            "set_at": r.created_at.isoformat(),
        }
        for r in rows
        if r.percent is not None
    ]


async def rate_for(conn: AsyncConnection, country: str | None) -> dict[str, Any] | None:
    code = country_code(country)
    return next((r for r in await current(conn) if r["country"] == code), None)


def amount_on(net: Decimal, percent: str) -> Decimal:
    return (net * Decimal(percent) / 100).quantize(_CENT, ROUND_HALF_UP)


async def tax_on(
    conn: AsyncConnection, *, country: str | None, net: Decimal
) -> tuple[Decimal, str] | None:
    """(tax amount, label such as "VAT 20%") for this net amount, or None when no rate is entered for the country."""
    found = await rate_for(conn, country)
    if found is None:
        return None
    return amount_on(net, found["percent"]), f"{found['tax_name']} {found['percent']}%"


async def set_rate(
    conn: AsyncConnection, operator: str, country: str, body: dict[str, Any]
) -> dict[str, Any]:
    """Enter a country's rate (a new row). An empty percentage removes it: online sales there stop."""
    code = country_code(country)
    if not re.fullmatch(r"[A-Z]{2}", code):
        raise TaxRateError("VALIDATION_FAILED", "Give the country as two letters, for example GB.")
    name = str(body.get("tax_name") or "").strip()[:20]
    raw = str(body.get("percent") or "").strip()
    percent = None
    if raw:
        try:
            percent = Decimal(raw)
        except InvalidOperation as e:
            raise TaxRateError("VALIDATION_FAILED", "The rate is not a number.") from e
        if (
            not percent.is_finite()
            or percent < 0
            or percent >= 100
            or percent != percent.quantize(Decimal("0.001"))
        ):
            raise TaxRateError(
                "VALIDATION_FAILED",
                "The rate is a percentage from 0 to below 100, with at most 3 decimals.",
            )
        if not name:
            raise TaxRateError("VALIDATION_FAILED", "Name the tax, for example VAT or GST.")
    await conn.execute(
        text(
            "INSERT INTO commercial.tax_rate (country, tax_name, percent, set_by, created_at) VALUES (:c, :n, :p, :by, clock_timestamp())"
        ),
        {"c": code, "n": name, "p": percent, "by": uuid.UUID(operator)},
    )
    await log_change(
        conn,
        kind="TAX_RATE_SET",
        ref=code,
        tenant_id=None,
        actor=operator,
        detail={"tax_name": name, "percent": raw or None},
    )
    return {"rates": await current(conn)}
