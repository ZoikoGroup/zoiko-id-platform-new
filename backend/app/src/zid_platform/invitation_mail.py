"""Sends the fixed team-invitation email (ZID-EM-004, "Invitation to join an organization").

This file is where the tenant module and the communication module meet, so it sits at the root with the other composition code (`main.py` plugs it into the tenant module at start-up).
Neither module imports the other: the tenant module only calls the hook it was given.

The email carries ONE token, `<workspace>_<ticket>` (a workspace name has no underscore), which the web app's /join page turns into the passkey setup address. It works once, as the ticket does.
An emailed link lets the invitee create a password (they have read that inbox), so once it is sent the inviter is not given it.
Sending never raises: the outcome is returned, and when it did not go the inviter holds the link, so a mail problem can never lose an invitation.
"""

from __future__ import annotations

import logging
import uuid
from datetime import datetime
from typing import Any

from zid_context import RequestContext, current_context
from zid_db import tenant_transaction

from zid_platform.api_auth import request_engine
from zid_platform.modules.authentication.ports import mark_ticket_emailed
from zid_platform.modules.communication.ports import (
    ContactError,
    Recipient,
    address_hash,
    normalize_address,
    send_email,
    set_principal_contact,
)

INVITATION_TEMPLATE = "ZID-EM-004"  # fixed words; only the merge fields below change
ROLE_WORDS = {
    "OWNER": "an Owner",
    "ADMIN": "an Admin",
    "APPROVER": "an Approver",
    "OPERATOR": "an Operator",
    "VIEWER": "a Viewer",
    "MEMBER": "a member",
}
_log = logging.getLogger("zid.invitation_mail")


def masked(address: str) -> str:
    """a***@example.com: enough for the sender to see which inbox, never the whole address in a response or a log."""
    local, _, domain = address.partition("@")
    return f"{local[:1]}***@{domain}" if domain else "***"


async def send_invitation_email(
    request: Any,
    *,
    tenant_id: str,
    principal_id: str,
    address: str,
    ticket: str,
    expires_at: datetime,
    slug: str,
    organization: str,
    inviter: str,
    role: str,
) -> dict[str, str]:
    """Send the invitation. Returns {"status": SENT | NOT_CONFIGURED | INVALID_ADDRESS | FAILED | <the communication module's own outcome>, "to": masked address}."""
    cfg = getattr(request.app.state, "email_config", None)
    sender = getattr(request.app.state, "email_sender", None)
    if cfg is None or sender is None:
        return {"status": "NOT_CONFIGURED"}
    try:
        to = normalize_address(address)
    except ContactError:
        return {"status": "INVALID_ADDRESS"}
    try:
        await _bind(request, tenant_id, principal_id, to, ticket)
        report = await send_email(
            request_engine(request),
            cfg,
            sender,
            cell_id=str(getattr(request.app.state, "home_cell", None) or ""),
            template_id=INVITATION_TEMPLATE,
            event_id=str(
                uuid.uuid4()
            ),  # every send has its own ticket, so every send is its own event
            event_type="tenant.member.invited",
            tenant_id=tenant_id,
            recipient=Recipient(to, await address_hash(to), None, "UTC", "en-US"),
            merge={
                "inviter_name": inviter,
                "organization_name": organization,
                "invited_role_label": ROLE_WORDS.get(role, "a member"),
                "expires_at_local": expires_at,
                "single_use_invitation_url": f"{slug}_{ticket}",
            },
        )
    except Exception:  # noqa: BLE001 - delivery must never change the invitation the person already has
        _log.warning("invitation email not sent", exc_info=False)
        await _unbind(request, tenant_id, ticket)
        return {"status": "FAILED", "to": masked(to)}
    if str(report.outcome) != "SENT":
        await _unbind(request, tenant_id, ticket)
    return {"status": str(report.outcome), "to": masked(to)}


def _transaction(request: Any, tenant_id: str) -> Any:
    ctx = current_context() or RequestContext("req_unknown", "cor_unknown", "zoiko-id", "unknown")
    return tenant_transaction(request_engine(request), ctx.with_identity(tenant_id, None))


async def _bind(
    request: Any, tenant_id: str, principal_id: str, address: str, ticket: str
) -> None:
    """Before sending: keep the address as the invitee's own contact, and mark the ticket as the one that went to it. That ticket may then
    create a password, so the inviter is not shown it once the email has gone."""
    async with _transaction(request, tenant_id) as conn:
        await set_principal_contact(conn, tenant_id, principal_id, address, actor=None)
        await mark_ticket_emailed(conn, ticket, await address_hash(address))


async def _unbind(request: Any, tenant_id: str, ticket: str) -> None:
    """The email did not go: the inviter is shown the link, so it must be a passkey link again."""
    async with _transaction(request, tenant_id) as conn:
        await mark_ticket_emailed(conn, ticket, None)
