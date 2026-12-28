"""The plan price list in a company's own currency (CR-206).

The approved directive rate card (ZID-COM-PRC-001) prices Infrastructure Starter and Professional in each market's currency. A company is quoted, charged and invoiced in one
currency, so each of those currencies gets its own price book. It holds the card's monthly platform fees, and the USD book's usage and add-on rates multiplied by the factor the
card itself uses for that currency (local fee over USD fee). The books follow the card and the USD book: change either and the next request publishes a new version. An order
keeps the book it was signed with."""

from __future__ import annotations

from datetime import datetime
from decimal import Decimal
from typing import Any

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncConnection

from zid_platform.modules.commercial.domain.rate_directive import market_of
from zid_platform.modules.commercial.domain.rating import BASE_SKU
from zid_platform.modules.commercial.infrastructure import catalogue_store as store

BOOK_CURRENCY = "USD"  # the operator's own price book
_OPTION_PLAN = {"INFRA-START": "LAUNCH", "INFRA-PRO": "BUSINESS"}
_FREE_PLAN = "DEVELOPER"

_CARD = (
    "FROM commercial.family_rate r JOIN commercial.family_rate_card c ON c.card_id = r.card_id "
    "WHERE c.status = 'ACTIVE' AND r.period = 'MONTHLY' AND r.sku IN ('INFRA-START', 'INFRA-PRO') "
)


async def currency_for_country(conn: AsyncConnection, country: str | None) -> str:
    """The currency a company in this country buys a plan in: its market's, or USD where the card prices no market."""
    market = market_of(country)
    if market is None:
        return BOOK_CURRENCY
    found = (
        await conn.execute(
            text("SELECT r.currency " + _CARD + "AND r.country = :m LIMIT 1"), {"m": market}
        )
    ).scalar()
    return str(found) if found else BOOK_CURRENCY


async def account_currency(conn: AsyncConnection, tenant_id: str) -> str | None:
    """The currency of the company's billing account, or None before it has one."""
    held = (
        await conn.execute(
            text(
                "SELECT a.currency FROM commercial.account a JOIN commercial.account_tenant t ON t.account_id = a.account_id "
                "WHERE t.tenant_id = CAST(:t AS uuid) AND t.effective_to IS NULL"
            ),
            {"t": tenant_id},
        )
    ).scalar()
    return str(held) if held else None


async def company_currency(conn: AsyncConnection, tenant_id: str, country: str | None) -> str:
    """The billing account's currency; before there is an account, the currency of the company's country."""
    return await account_currency(conn, tenant_id) or await currency_for_country(conn, country)


Terms = tuple[
    Decimal, int, int | None, Decimal | None
]  # rate, per how many units, included, minimum
_SIX_PLACES = Decimal("0.000001")


def _terms(line: Any) -> Terms:
    included, minimum = line["included_quantity"], line["minimum_amount"]
    return (
        Decimal(line["unit_rate"]), int(line["unit_divisor"]),
        None if included is None else int(included), None if minimum is None else Decimal(minimum),
    )  # fmt: skip


async def _lines_for(
    conn: AsyncConnection, fees: dict[str, Decimal], now: datetime
) -> dict[tuple[str, str], Terms]:
    """Every line of a local book: the card's fees as written, then each usage and add-on rate of the USD book at the card's factor."""
    free: Terms = (Decimal(0), 1, None, None)
    out: dict[tuple[str, str], Terms] = {
        (BASE_SKU, plan): (fee, 1, None, None) for plan, fee in fees.items()
    }
    out[(BASE_SKU, _FREE_PLAN)] = free
    usd = await store.approved_price_book(conn, now)
    if usd is None:
        return out
    lines = await store.lines(conn, str(usd["price_book_id"]))
    usd_fees = {
        ln["plan_code"]: Decimal(ln["unit_rate"]) for ln in lines if ln["sku_id"] == BASE_SKU
    }
    factors = {plan: fee / usd_fees[plan] for plan, fee in fees.items() if usd_fees.get(plan)}
    if not factors:
        return out
    # a plan the card does not price (Scale) takes the factor of the largest plan it does price
    fallback = factors.get("BUSINESS", next(iter(factors.values())))
    for ln in lines:
        if ln["sku_id"] == BASE_SKU:
            continue
        factor = factors.get(ln["plan_code"], fallback)
        rate, divisor, included, minimum = _terms(ln)
        out[(ln["sku_id"], ln["plan_code"])] = (
            (rate * factor).quantize(_SIX_PLACES), divisor, included,
            None if minimum is None else (minimum * factor).quantize(_SIX_PLACES),
        )  # fmt: skip
    return out


async def price_book_for(
    conn: AsyncConnection, currency: str, now: datetime
) -> dict[str, Any] | None:
    """The approved price book in this currency, published from the active rate card when it is missing or the card's fees have changed."""
    if currency == BOOK_CURRENCY:
        return await store.approved_price_book(conn, now)
    rows = (
        await conn.execute(
            text(
                "SELECT r.sku, r.minimum_amount, c.version, c.created_by, c.activated_by "
                + _CARD
                + "AND r.currency = :c"
            ),
            {"c": currency},
        )
    ).all()
    fees = {_OPTION_PLAN[r[0]]: Decimal(r[1]) for r in rows if r[1] is not None}
    if not fees:
        return None
    wanted = await _lines_for(conn, fees, now)

    async def current() -> dict[str, Any] | None:
        book = await store.approved_price_book(conn, now, currency)
        if book is None:
            return None
        have = {
            (ln["sku_id"], ln["plan_code"]): _terms(ln)
            for ln in await store.lines(conn, str(book["price_book_id"]))
        }
        return book if have == wanted else None

    if (book := await current()) is not None:
        return book
    await conn.execute(
        text("SELECT pg_advisory_xact_lock(hashtext('price-book:' || :c))"), {"c": currency}
    )
    if (book := await current()) is not None:  # another request published it while this one waited
        return book
    version, author, approver = rows[0][2], str(rows[0][3]), str(rows[0][4])
    draft = await store.create_draft(
        conn, copy_of=None, currency=currency, created_by=author,
        note=f"{currency} fees from the approved rate card version {version} (ZID-COM-PRC-001), usage and add-on rates at the card's factor",
    )  # fmt: skip
    for (sku, plan), (rate, divisor, included, minimum) in wanted.items():
        await store.put_line(
            conn, str(draft["price_book_id"]), sku_id=sku, plan_code=plan, unit_rate=rate,
            unit_divisor=divisor, included_quantity=included, minimum_amount=minimum,
        )  # fmt: skip
    await store.approve(
        conn, str(draft["price_book_id"]), approver=approver, effective_from=now, now=now
    )
    return await store.price_book(conn, str(draft["price_book_id"]))
