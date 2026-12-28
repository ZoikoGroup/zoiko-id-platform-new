"""A company chooses an identity-verification plan and pays its monthly minimum up front on Stripe (30 Nov 2026).

The rules, in the words a company would use:
- the price comes only from the operator-set tier price, never from the browser; the buyer states the figures they reviewed and a change since is refused so they review again;
- the plan switches on only when Stripe confirms the exact minimum, never because a page was reached, and one payment can switch on one plan once;
- the row keeps the price it was chosen at, so a later operator change never reprices a company that has already paid;
- a move to a bigger plan is self-serve; a move to a smaller one, or to the same one, is not (it would take effect at the end of a period, which is arranged with the team);
- usage above the minimum is a separate monthly settlement and is not charged here.
Nothing here charges a card or talks to Stripe: the route opens Stripe's page for the amount returned here and calls `activate` once Stripe confirms.
"""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta
from decimal import Decimal, InvalidOperation
from typing import Any

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncConnection

from zid_platform.modules.commercial.ports import (
    invoicing,
    market_of,
    orders,
    tax_register,
    to_minor_units,
)
from zid_platform.modules.verify_api.application import people_settlement_service as settlements
from zid_platform.modules.verify_api.application import unlimited_service, usage_service
from zid_platform.modules.verify_api.application.people_tier_service import LABEL, TIERS
from zid_platform.modules.verify_api.domain.model import PartnerError
from zid_platform.modules.verify_api.domain.plan_standing import standing as plan_standing
from zid_platform.modules.verify_api.infrastructure import people_subscription_store as sub
from zid_platform.modules.verify_api.infrastructure import people_tier_store as tiers


def view(r: dict[str, Any] | None) -> dict[str, Any] | None:
    if r is None:
        return None
    return {
        "subscription_id": str(r["subscription_id"]),
        "tier": r["tier"],
        "name": LABEL.get(r["tier"], r["tier"]),
        "status": r["status"],
        "currency": r["currency"],
        "charge": format(r["charge"], "f"),
        "minimum_monthly": format(r["minimum_monthly"], "f"),
        "tax_amount": format(r["tax_amount"], "f"),
        "activated_at": r["activated_at"].isoformat() if r["activated_at"] else None,
    }


def _dec(value: str, what: str) -> Decimal:
    try:
        return Decimal(str(value).strip())
    except (InvalidOperation, ValueError) as e:
        raise PartnerError("VALIDATION_FAILED", f"The {what} is not a number.") from e


async def offer(
    conn: AsyncConnection, tenant_id: str, *, payable: bool, country: str | None = None
) -> dict[str, Any]:
    """What a company can choose today and where it stands, at the prices of its market with the tax on the monthly minimum. Reads only."""
    account = await invoicing.account_of_tenant(conn, tenant_id)
    where = (account or {}).get("country") or (country or "").strip().upper() or None
    market = (
        market_of(where) if where else "US"
    )  # no country yet: the US prices are shown, and nothing can be bought without one
    now_prices = await tiers.current(conn, market) if market else {}
    plans = []
    for t in TIERS:
        r = now_prices.get(t)
        if r is None:
            continue
        due = await tax_register.tax_on(conn, country=where, net=r["minimum_monthly"])
        plans.append(
            {
                "tier": t,
                "name": LABEL[t],
                "currency": r["currency"],
                "charge": format(r["charge"], "f"),
                "minimum_monthly": format(r["minimum_monthly"], "f"),
                "tax_amount": format(due[0], "f") if due else None,
                "tax_label": due[1] if due else None,
                "total": format(r["minimum_monthly"] + due[0], "f") if due else None,
            }
        )
    return {
        "unlimited": await unlimited_service.current(conn, tenant_id),
        "market": market,
        "country": where,
        "plans": plans,
        "enterprise": {"tier": "enterprise", "name": "Enterprise", "custom": True},
        "active": view(await sub.active(conn, tenant_id)),
        "waiting": view(await sub.latest_waiting(conn, tenant_id)),
        "settlements": await settlements.own(conn, tenant_id),
        "purchase_enabled": payable,
        "needs_billing_details": account is None,
        "billing_name": account["legal_name"] if account else None,
        "note": "You pay the monthly minimum now. Checks above the minimum are settled monthly. A plan changes only after Stripe confirms your payment.",
    }


async def standing(
    conn: AsyncConnection, tenant_id: str, *, now: datetime | None = None
) -> dict[str, Any]:
    """Where the company stands in its plan this calendar month (UTC): what it has spent, the credit and the checks still left. Reads only; counts and money, never a person or a claim."""
    n = now or datetime.now(UTC)
    month = date(n.year, n.month, 1)
    nxt = settlements.next_month(month)
    active = await sub.active(conn, tenant_id)
    checks = await usage_service.billable_checks(conn, month)
    out: dict[str, Any] = {
        "month": month.isoformat()[:7],
        "period_start": month.isoformat(),
        "period_end": (nxt - timedelta(days=1)).isoformat(),
        "days_left": (nxt - n.date()).days,
        "plan": view(active),
        "unlimited": await unlimited_service.current(conn, tenant_id),
        "checks_used": checks,
        "standing": None,
        "settlements": (await settlements.own(conn, tenant_id))[:6],
        "note": "Counts completed production checks only; a sandbox test is never usage. Checks above your credit are not blocked: they are settled monthly at the price you signed.",
    }
    if active is not None:
        s = plan_standing(charge=active["charge"], minimum=active["minimum_monthly"], checks=checks)
        out["standing"] = {
            k: (format(v, "f") if isinstance(v, Decimal) else v) for k, v in s.items()
        }
    return out


async def start(
    conn: AsyncConnection,
    tenant_id: str,
    tier: str,
    *,
    expected_charge: str,
    expected_minimum: str,
    expected_currency: str,
    principal: str,
    legal_name: str | None,
    country: str | None,
    now: datetime | None = None,
) -> dict[str, Any]:
    """Hold the plan for payment and return the exact amount to pay. A plan with no minimum starts at once (there is nothing to pay)."""
    now = now or datetime.now(UTC)
    if tier not in TIERS:
        raise PartnerError(
            "PLAN_UNKNOWN",
            "Choose Essentials, Business or Advanced. Enterprise is arranged with our team.",
        )
    if await unlimited_service.current(conn, tenant_id) is not None:
        raise PartnerError(
            "UNLIMITED_ALREADY_GRANTED",
            "Your company has unlimited identity verification, so there is no plan to buy.",
        )
    known = await invoicing.account_of_tenant(conn, tenant_id)
    where = (known or {}).get("country") or (country or "").strip().upper()
    if not where:
        raise PartnerError(
            "BILLING_DETAILS_REQUIRED",
            "Enter your company's legal name and country so the invoice is issued to the right company.",
        )
    market = market_of(where)
    if market is None:
        raise PartnerError(
            "MARKET_NOT_PRICED",
            "There is no published price for your country yet. Ask our team for a quote.",
        )
    price = (await tiers.current(conn, market)).get(tier)
    if price is None:
        raise PartnerError("PRICE_NOT_PUBLISHED", "This plan has no published price yet.")
    if (
        _dec(expected_charge, "price per check") != price["charge"]
        or _dec(expected_minimum, "monthly minimum") != price["minimum_monthly"]
        or expected_currency.upper() != price["currency"]
    ):
        raise PartnerError(
            "PRICE_CHANGED",
            f"The price changed since you reviewed it. It is now {format(price['charge'], 'f')} per check with a {format(price['minimum_monthly'], 'f')} {price['currency']} monthly minimum. Review it again.",
        )
    current = await sub.active(conn, tenant_id)
    if current is not None:
        if current["tier"] == tier:
            raise PartnerError("ALREADY_ON_PLAN", "Your company is already on this plan.")
        if current["minimum_monthly"] >= price["minimum_monthly"]:
            raise PartnerError(
                "DOWNGRADE_NOT_SELF_SERVE",
                "A move to a smaller plan takes effect at the end of your billing period, so it cannot be bought here.",
            )
    due = await tax_register.tax_on(conn, country=where, net=price["minimum_monthly"])
    if due is None:
        raise PartnerError(
            "TAX_NOT_CONFIGURED",
            "Tax is not set up for your country yet, so this plan cannot be bought online. Nothing was charged. Ask our team.",
        )
    account = await orders.account_of(conn, tenant_id)
    if account is None:
        if not legal_name or not legal_name.strip():
            raise PartnerError(
                "BILLING_DETAILS_REQUIRED",
                "Enter your company's legal name and country so the invoice is issued to the right company.",
            )
        account = await orders.create_account(
            conn,
            legal_name=legal_name.strip(),
            kind="DIRECT",
            country=where,
            currency=price["currency"],
            reseller_of=None,
            actor=principal,
        )
        await orders.link_tenant(conn, account, tenant_id, now)
    held = await sub.waiting(conn, tenant_id, tier)
    if held is not None and (
        held["charge"],
        held["minimum_monthly"],
        held["currency"],
        held["country"],
        held["tax_amount"],
    ) != (
        price["charge"],
        price["minimum_monthly"],
        price["currency"],
        where,
        due[0],
    ):
        await _cancel(conn, tenant_id, held)
        held = None
    if held is None:
        held = await sub.insert_waiting(
            conn,
            tenant_id=tenant_id,
            tier=tier,
            currency=price["currency"],
            charge=price["charge"],
            minimum_monthly=price["minimum_monthly"],
            country=where,
            tax_amount=due[0],
            tax_code=due[1],
            created_by=principal,
        )
    if held["minimum_monthly"] == 0:
        await sub.supersede_active(conn, tenant_id, now)
        await sub.mark_active(
            conn,
            tenant_id,
            str(held["subscription_id"]),
            payment_ref=f"no-payment-{held['subscription_id']}",
            amount_minor=0,
            now=now,
        )
        return {
            "subscription": view(await sub.get(conn, tenant_id, str(held["subscription_id"]))),
            "amount": "0.00",
            "currency": price["currency"],
            "label": LABEL[tier],
            "activated": True,
        }
    return {
        "subscription": view(held),
        "amount": format(held["minimum_monthly"], "f"),
        "tax_amount": format(held["tax_amount"], "f"),
        "tax_label": held["tax_code"],
        "currency": held["currency"],
        "label": LABEL[tier],
        "activated": False,
    }


async def _cancel(conn: AsyncConnection, tenant_id: str, held: dict[str, Any]) -> None:
    await conn.execute(
        text(
            "UPDATE verify.people_subscription SET status = 'CANCELLED', ended_at = now() WHERE tenant_id = :t AND subscription_id = :i AND status = 'PENDING_PAYMENT'"
        ),
        {"t": held["tenant_id"], "i": held["subscription_id"]},
    )


async def activate(
    conn: AsyncConnection,
    tenant_id: str,
    subscription_id: str,
    *,
    payment_ref: str,
    amount_minor: int,
    currency: str,
    now: datetime | None = None,
) -> dict[str, Any]:
    """Switch the plan on for exactly the confirmed payment. Repeating the same confirmation changes nothing."""
    now = now or datetime.now(UTC)
    row = await sub.get(conn, tenant_id, subscription_id, lock=True)
    if row is None:
        raise PartnerError("NOT_FOUND", "No plan was asked for with that number.")
    if row["status"] == "ACTIVE" and row["payment_ref"] == payment_ref:
        return {"activated": True, "subscription": view(row)}
    if row["status"] != "PENDING_PAYMENT":
        raise PartnerError("PLAN_STATE_INVALID", "That plan is not waiting for payment.")
    if currency.upper() != row["currency"] or amount_minor != to_minor_units(
        row["minimum_monthly"] + row["tax_amount"], row["currency"]
    ):
        raise PartnerError(
            "PAYMENT_AMOUNT_MISMATCH",
            "The payment is not for the amount this plan costs, so the plan was not switched on.",
        )
    await sub.supersede_active(conn, tenant_id, now)
    await sub.mark_active(
        conn,
        tenant_id,
        subscription_id,
        payment_ref=payment_ref,
        amount_minor=amount_minor,
        now=now,
    )
    done = await sub.get(conn, tenant_id, subscription_id)
    return {"activated": True, "subscription": view(done)}


async def find(
    conn: AsyncConnection, tenant_id: str, subscription_id: str | None
) -> dict[str, Any] | None:
    """The plan row the caller names, or the newest one waiting for payment."""
    if subscription_id:
        return await sub.get(conn, tenant_id, subscription_id)
    return await sub.latest_waiting(conn, tenant_id)


async def remember_session(
    conn: AsyncConnection, tenant_id: str, subscription_id: str, session_id: str
) -> None:
    await sub.remember_session(conn, tenant_id, subscription_id, session_id)
