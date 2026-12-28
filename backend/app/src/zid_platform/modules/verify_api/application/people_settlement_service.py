"""The monthly settlement of identity-verification checks above the minimum (30 Nov 2026).

A company pays its plan's monthly minimum up front. When a month has ended, an operator runs the settlement and each company with a plan is charged what its month came to beyond what it
already paid:

    month's charge = the greater of (completed production checks x the plan's price per check) and the plan's monthly minimum
    already paid   = the minimum, for the month the plan was bought in (it was paid up front); nothing for later months
    due now        = the month's charge less what was already paid

The price and minimum are the ones the company signed (stored on its plan), never today's. A month is settled once per company: a settled month is skipped, a failed charge is tried again
on the next run, and the charge carries a key so a retry after a timeout can never charge twice. A company with no saved payment method is a failed settlement with a reason, not an error.
Only completed PRODUCTION checks with a final result count; a sandbox test is never usage.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from decimal import ROUND_HALF_EVEN, Decimal
from typing import Any

from sqlalchemy.ext.asyncio import AsyncConnection
from zid_db import in_tenant

from zid_platform.modules.commercial.ports import invoicing, tax_register
from zid_platform.modules.verify_api.application import unlimited_service, usage_service
from zid_platform.modules.verify_api.application.people_tier_service import LABEL
from zid_platform.modules.verify_api.domain.model import PartnerError
from zid_platform.modules.verify_api.infrastructure import people_settlement_store as store

_CENT = Decimal("0.01")

# The fixed system principal a scheduled settlement is recorded under: never a person.
SCHEDULER = "00000000-0000-0000-0000-0000000b11e5"


@dataclass(frozen=True)
class AutoPolicy:
    """How the worker's scheduled run treats a charge that failed: wait this long, try at most this many times, then leave it for an operator."""

    retry_after: timedelta
    max_attempts: int


def next_month(month: date) -> date:
    return date(month.year + (month.month == 12), month.month % 12 + 1, 1)


def previous_month(now: datetime) -> date:
    """The first day of the month before the one `now` is in: the month a scheduled run settles."""
    return date(now.year - (now.month == 1), (now.month - 2) % 12 + 1, 1)


def check_month(value: str, now: datetime | None = None) -> date:
    """The first day of a month that has ended, or the reason it cannot be settled yet."""
    month = usage_service.check_month(value)
    n = now or datetime.now(UTC)
    if next_month(month) > date(n.year, n.month, 1):
        raise PartnerError("MONTH_NOT_OVER", "A month can be settled only after it has ended.")
    return month


def amounts(
    *, charge: Decimal, minimum: Decimal, checks: int, bought_in_month: bool
) -> dict[str, Decimal]:
    """The usage, what was already paid and what is due now. Money is Decimal, rounded once to the cent."""
    usage = (charge * checks).quantize(_CENT, ROUND_HALF_EVEN)
    month_charge = max(usage, minimum)
    prepaid = minimum if bought_in_month else Decimal("0.00")
    return {
        "usage": usage,
        "month_charge": month_charge,
        "prepaid": prepaid,
        "due": max(month_charge - prepaid, Decimal("0.00")),
    }


def view(r: dict[str, Any]) -> dict[str, Any]:
    return {
        "settlement_id": str(r["settlement_id"]),
        "tenant_id": str(r["tenant_id"]),
        "month": r["month"].isoformat()[:7],
        "tier": r["tier"],
        "name": LABEL.get(r["tier"], r["tier"]),
        "currency": r["currency"],
        "charge": format(r["charge"], "f"),
        "minimum_monthly": format(r["minimum_monthly"], "f"),
        "checks": r["checks"],
        "usage_amount": format(r["usage_amount"], "f"),
        "prepaid": format(r["prepaid"], "f"),
        "amount_due": format(r["amount_due"], "f"),
        "tax_amount": format(r["tax_amount"], "f"),
        "status": r["status"],
        "failure_code": r["failure_code"],
        "attempts": r["attempts"],
        "settled_at": r["settled_at"].isoformat() if r["settled_at"] else None,
    }


async def settle_company(
    conn: AsyncConnection,
    plan: dict[str, Any],
    month: date,
    *,
    payments: Any,
    operator: str,
    now: datetime,
    auto: AutoPolicy | None = None,
) -> dict[str, Any]:
    """Settle one company's month inside its own tenant scope. Skips a month that is already settled; retries one that failed (a scheduled run waits and gives up, see AutoPolicy)."""
    tenant = str(plan["tenant_id"])
    existing = await store.get(conn, tenant, month)
    if existing is not None and existing["status"] in ("PAID", "NOTHING_DUE"):
        return {**view(existing), "skipped": True}
    # a failed charge in a scheduled run: not every ten seconds, and not for ever
    if auto is not None and existing is not None:
        settled_at = existing["settled_at"]
        waiting = settled_at is not None and now - settled_at < auto.retry_after
        if existing["attempts"] >= auto.max_attempts or waiting:
            return {**view(existing), "skipped": True, "held": True}
    checks = await usage_service.billable_checks(conn, month)
    bought_in_month = plan["activated_at"].date().replace(day=1) == month
    a = amounts(
        charge=plan["charge"],
        minimum=plan["minimum_monthly"],
        checks=checks,
        bought_in_month=bought_in_month,
    )
    row = existing or await store.insert(
        conn,
        tenant_id=tenant,
        plan=plan,
        month=month,
        checks=checks,
        usage_amount=a["usage"],
        prepaid=a["prepaid"],
        amount_due=a["due"],
        created_by=operator,
    )
    sid = str(row["settlement_id"])
    attempts = int(row["attempts"])
    if a["due"] == 0:
        await store.record_result(
            conn,
            sid,
            status="NOTHING_DUE",
            payment_ref=None,
            failure_code=None,
            attempts=attempts,
            now=now,
        )
        return {**view(await store.get(conn, tenant, month) or row), "skipped": False}
    customer = await invoicing.payment_customer(conn, tenant)
    if customer is None:
        await store.record_result(
            conn,
            sid,
            status="FAILED",
            payment_ref=None,
            failure_code="NO_PAYMENT_CUSTOMER",
            attempts=attempts,
            now=now,
        )
        return {**view(await store.get(conn, tenant, month) or row), "skipped": False}
    # a plan bought before tax was added keeps no country: the billing account's is used
    country = plan["country"] or (await invoicing.account_of_tenant(conn, tenant) or {}).get(
        "country"
    )
    due = await tax_register.tax_on(conn, country=country, net=a["due"])
    if due is None:  # no rate entered: never charged as zero
        await store.record_result(
            conn,
            sid,
            status="FAILED",
            payment_ref=None,
            failure_code="TAX_NOT_CONFIGURED",
            attempts=attempts,
            now=now,
        )
        return {**view(await store.get(conn, tenant, month) or row), "skipped": False}
    tax_due = due[0]
    result = await payments.capture(
        invoice_id=f"verify-settlement-{sid}",
        amount=a["due"] + tax_due,
        currency=plan["currency"],
        idempotency_key=f"verify-settle-{tenant}-{month.isoformat()}-a{attempts + 1}",
        customer_ref=customer,
    )
    if result.status == "CAPTURED":
        await store.record_result(
            conn,
            sid,
            status="PAID",
            payment_ref=result.provider_ref,
            failure_code=None,
            attempts=attempts + 1,
            now=now,
            tax_amount=tax_due,
            tax_code=due[1],
        )
    else:
        await store.record_result(
            conn,
            sid,
            status="FAILED",
            payment_ref=None,
            failure_code=result.failure_code or "PAYMENT_FAILED",
            attempts=attempts + 1,
            now=now,
        )
    return {**view(await store.get(conn, tenant, month) or row), "skipped": False}


async def run_month(
    conn: AsyncConnection,
    month: date,
    *,
    payments: Any,
    operator: str,
    now: datetime | None = None,
    auto: AutoPolicy | None = None,
) -> dict[str, Any]:
    """Settle every company that had a plan in the month. The caller holds the operator scope; each company is then handled inside its own tenant scope."""
    now = now or datetime.now(UTC)
    plans = await store.plans_in_month(conn, month, next_month(month))
    items: list[dict[str, Any]] = []
    unlimited = 0
    for plan in plans:
        async with in_tenant(conn, str(plan["tenant_id"])):
            # a company an operator gave unlimited access in this month owes nothing for it (CR-210)
            if await unlimited_service.covers_month(
                conn, str(plan["tenant_id"]), month, next_month(month)
            ):
                unlimited += 1
                continue
            items.append(
                await settle_company(
                    conn, plan, month, payments=payments, operator=operator, now=now, auto=auto
                )
            )
    charged = [i for i in items if i["status"] == "PAID" and not i["skipped"]]
    return {
        "month": month.isoformat()[:7],
        "companies": len(items),
        "unlimited": unlimited,
        "charged": len(charged),
        "nothing_due": sum(1 for i in items if i["status"] == "NOTHING_DUE" and not i["skipped"]),
        "failed": sum(1 for i in items if i["status"] == "FAILED"),
        "already_settled": sum(1 for i in items if i["skipped"] and not i.get("held")),
        "waiting_to_retry": sum(1 for i in items if i.get("held")),
        "total_charged": format(
            sum(
                (Decimal(i["amount_due"]) + Decimal(i["tax_amount"]) for i in charged),
                Decimal("0.00"),
            ),
            "f",
        ),
        "items": items,
    }


async def month_view(conn: AsyncConnection, month: date) -> dict[str, Any]:
    return {
        "month": month.isoformat()[:7],
        "items": [view(r) for r in await store.for_month(conn, month)],
    }


async def own(conn: AsyncConnection, tenant_id: str) -> list[dict[str, Any]]:
    return [view(r) for r in await store.for_tenant(conn, tenant_id)]
