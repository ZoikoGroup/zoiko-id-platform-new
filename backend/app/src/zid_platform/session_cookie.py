"""Which browser cookie carries the cell session for which client.

The customer console and the Operator Console can be served from the same host (the operator one under /operator). A `__Host-` cookie must be Path=/, so it cannot be scoped to a path; if both
consoles used one cookie name, signing in to one would replace the other's session and signing out of one would end the other. So the Operator Console's OIDC clients (ZID_OPERATOR_CLIENT_IDS)
get their own cookie name, and every other client keeps the existing one. The choice is by client, never by anything the browser can influence beyond the client id it already has to present.
"""

from __future__ import annotations

from fastapi import Request

CUSTOMER_SESSION_COOKIE = "__Host-zid_session"
OPERATOR_SESSION_COOKIE = "__Host-zid_operator_session"


def session_cookie_name(request: Request, client_id: str | None) -> str:
    """The cookie name for this client: the operator one for an Operator Console client, else the customer one."""
    operator = getattr(request.app.state, "operator_settings", None)
    ids = getattr(operator, "client_ids", ()) or ()
    return (
        OPERATOR_SESSION_COOKIE
        if client_id is not None and client_id in ids
        else CUSTOMER_SESSION_COOKIE
    )
