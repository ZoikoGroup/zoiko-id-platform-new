"""What an unpaid or held account may no longer start (CR-027). It only ever stops new work.

Sign-in, revocation, recovery, export, audit evidence and everything already running are never asked here. It applies in every commercial enforcement mode: a company reaches
these states only by an operator's action or a configured overdue policy, never by a plan check.
"""

from __future__ import annotations

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncConnection
from zid_errors import ErrorDetail, ZidError

from zid_platform.modules.commercial.domain import invoicing as inv

_WHAT = {
    inv.NEW_ENTITIES: "add new applications, connectors or agents",
    inv.METERED_EXTRAS: "start new verification checks or issue new credentials",
}


async def require_not_restricted(conn: AsyncConnection, category: str) -> None:
    """Refuse when this company's billing state, or a safety hold, has taken `category` away. The connection is the company's own."""
    row = (
        await conn.execute(
            text(
                "SELECT state, safety_hold FROM commercial.billing_account_state "
                "WHERE tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid"
            )
        )
    ).first()
    if row is None:
        return
    state, hold = str(row[0]), bool(row[1])
    if category not in inv.restricted(state, hold):
        return
    why = (
        "Your account is on hold"
        if hold
        else "Your account is suspended because an invoice is unpaid"
        if state == "SUSPENDED"
        else "Your account is closing"
    )
    cure = (
        "Contact support." if hold or state != "SUSPENDED" else "Pay it under Billing to continue."
    )
    raise ZidError(
        "ACCOUNT_RESTRICTED",
        f"{why}, so you cannot {_WHAT.get(category, 'make this change')}. What you already have keeps working. {cure}",
        http_status=403 if hold else 402,
        details=[
            ErrorDetail(field="account", issue="SAFETY_HOLD" if hold else state),
            ErrorDetail(field="restriction", issue=category),
        ],
    )
