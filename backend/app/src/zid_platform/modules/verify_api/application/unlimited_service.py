"""Unlimited identity verification for a company an operator chooses (CR-210).

The operator sees every company whose company check is complete and may give one of them unlimited identity verification. It changes payment only: the company check, the sandbox checks, the go-live decision,
the person's consent and the verification rules are untouched.
"""

from __future__ import annotations

from collections.abc import Awaitable, Callable
from datetime import UTC, date, datetime
from typing import Any

from sqlalchemy.ext.asyncio import AsyncConnection
from zid_db import in_tenant

from zid_platform.modules.verify_api.application import go_live_service, usage_service
from zid_platform.modules.verify_api.domain import unlimited as rules
from zid_platform.modules.verify_api.domain.model import PartnerError
from zid_platform.modules.verify_api.infrastructure import unlimited_store as db

Directory = Callable[[AsyncConnection], Awaitable[list[tuple[str, str]]]]
_directory: Directory | None = None


def configure_directory(source: Directory | None) -> None:
    """The composition root says how to list companies (this module imports no tenant code). Unset, the list is empty."""
    global _directory
    _directory = source


def view(r: dict[str, Any] | None) -> dict[str, Any] | None:
    """What the company itself may see: that it has it, and since when. Never who gave it or the operator's words."""
    if r is None or not rules.in_force(r):
        return None
    return {"granted_at": r["granted_at"].isoformat()}


async def current(conn: AsyncConnection, tenant_id: str) -> dict[str, Any] | None:
    """Inside the company's own scope."""
    return next((view(r) for r in await db.history(conn, tenant_id) if rules.in_force(r)), None)


async def covers_month(conn: AsyncConnection, tenant_id: str, first: date, following: date) -> bool:
    return any(rules.covers_month(r, first, following) for r in await db.history(conn, tenant_id))


async def _company(
    conn: AsyncConnection, tenant_id: str, name: str, now: datetime
) -> dict[str, Any] | None:
    """One row of the operator's list, or None when the company has neither a completed company check nor a record of access."""
    async with in_tenant(conn, tenant_id), conn.begin_nested():
        check = await go_live_service.company_check(conn, tenant_id)
        rows = await db.history(conn, tenant_id)
        row = next((r for r in rows if r["revoked_at"] is None), None)
        if not check["verified"] and row is None:
            return None
        checks = await usage_service.billable_checks(conn, date(now.year, now.month, 1))
        production = await go_live_service.production_open(conn)
    active = rules.in_force(row)
    return {
        "tenant_id": tenant_id,
        "company": name,
        "company_verified": bool(check["verified"]),
        "production_open": production,
        "checks_this_month": checks,
        "unlimited": active,
        "granted_at": row["granted_at"].isoformat() if row and active else None,
        "reason": row["reason"] if row and active else None,
    }


def _previous(month: date) -> date:
    return date(month.year - (month.month == 1), (month.month - 2) % 12 + 1, 1)


async def usage(
    conn: AsyncConnection, tenant_id: str, *, now: datetime | None = None, months: int = 12
) -> dict[str, Any]:
    """What a company with unlimited access has used: month by month and per application, live and test apart. Counts only, never a person. Operator scope."""
    now = now or datetime.now(UTC)
    month = date(now.year, now.month, 1)
    found: list[dict[str, Any]] = []
    async with in_tenant(conn, tenant_id):
        if not await db.history(conn, tenant_id):
            raise PartnerError("NOT_FOUND", "This company has never had unlimited access.")
        for index in range(months):
            report = await usage_service.report(conn, month)
            # the current month is always shown; an earlier one only when something happened in it
            if index == 0 or report["items"]:
                found.append(
                    {
                        "month": report["month"],
                        "unlimited": await covers_month(
                            conn,
                            tenant_id,
                            month,
                            date(month.year + (month.month == 12), month.month % 12 + 1, 1),
                        ),
                        "checks_completed": report["reconciliation"]["checks_completed"][
                            "sessions"
                        ],
                        "live": report["totals"]["production"],
                        "test": report["totals"]["sandbox"],
                        "applications": report["items"],
                    }
                )
            month = _previous(month)
    return {
        "tenant_id": tenant_id,
        "months": found,
        "checks_completed": sum(m["checks_completed"] for m in found),
    }


async def require_live_allowed(conn: AsyncConnection, tenant_id: str) -> None:
    """Before a new live check. While unlimited access is in force nothing limits it. A company never given it is not touched. After an operator takes it away a paid plan is needed, or checks would run that nobody pays for."""
    rows = await db.history(conn, tenant_id)
    if not rows or any(rules.in_force(r) for r in rows):
        return
    if not await go_live_service.has_paid_plan(conn):
        raise PartnerError(
            "PRODUCT_NOT_ENTITLED",
            "Unlimited identity verification has ended for this company. Choose a paid plan to run live checks again.",
        )


async def companies(conn: AsyncConnection) -> list[tuple[str, str]]:
    """(tenant_id, name) of every company that is not closed. Operator scope."""
    return await _directory(conn) if _directory else []


async def operator_list(
    conn: AsyncConnection, *, now: datetime | None = None
) -> list[dict[str, Any]]:
    """Every company with a completed company check (and any that still holds access). Operator scope."""
    now = now or datetime.now(UTC)
    if _directory is None:
        return []
    found = [
        await _company(conn, tenant_id, name, now) for tenant_id, name in await _directory(conn)
    ]
    return [f for f in found if f is not None]


async def grant(
    conn: AsyncConnection,
    tenant_id: str,
    operator: str,
    *,
    reason: str,
    now: datetime | None = None,
) -> dict[str, Any]:
    now = now or datetime.now(UTC)
    clean = rules.check_grant(reason)
    async with in_tenant(conn, tenant_id):
        if not (await go_live_service.company_check(conn, tenant_id))["verified"]:
            raise PartnerError(
                "GO_LIVE_COMPANY_NOT_VERIFIED",
                "This company has not completed its company verification, so it cannot be given unlimited access.",
            )
        if await db.open_row(conn, tenant_id) is not None:
            raise PartnerError(
                "UNLIMITED_ALREADY_GRANTED", "This company already has unlimited access."
            )
        await db.insert(
            conn, tenant_id=tenant_id, reason=clean, granted_by=operator, granted_at=now
        )
        given = await current(conn, tenant_id)
    assert given is not None
    return {"tenant_id": tenant_id, **given}


async def revoke(
    conn: AsyncConnection,
    tenant_id: str,
    operator: str,
    reason: str,
    *,
    now: datetime | None = None,
) -> dict[str, Any]:
    now = now or datetime.now(UTC)
    clean = " ".join((reason or "").split())
    if len(clean) < 10:
        raise PartnerError(
            "VALIDATION_FAILED", "Say why in at least 10 characters. It is kept on the record."
        )
    async with in_tenant(conn, tenant_id):
        held = await db.open_row(conn, tenant_id)
        if held is None:
            raise PartnerError("NOT_FOUND", "This company has no unlimited access to take away.")
        await db.close(conn, held["access_id"], by=operator, at=now, reason=clean[:500])
    return {"tenant_id": tenant_id, "unlimited": False}
