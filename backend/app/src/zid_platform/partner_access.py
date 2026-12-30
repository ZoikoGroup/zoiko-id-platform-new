"""What a partner app may call with a person's access token (CR-216). Deny by default.

A partner app is an OAuth client that is not first-party. When a person signs in to one, its access token names that
person, so without this list the app could call whatever the person can: their sessions, their consents, their
administrative actions. A scope check alone is not enough, because several routes under the same scope open identity
documents or decide reviews. So every route a partner's user token may reach is named here, with the scope it needs.

Not affected: Zoiko's own consoles (first-party) and machine clients (client_credentials: no identity session).
"""

from __future__ import annotations

PARTNER_ROUTES: dict[tuple[str, str], str] = {
    ("GET", "/oauth2/userinfo"): "openid",
    ("POST", "/verifications"): "verification:execute",
    ("POST", "/verifications/{verification_id}:cancel"): "verification:execute",
    ("POST", "/verifications/{verification_id}:reverify"): "verification:execute",
    ("POST", "/v2/self-run/verifications"): "verification:execute",
    ("POST", "/v2/self-run/verifications/{verification_id}/chip"): "verification:execute",
    ("GET", "/verifications/{verification_id}"): "verification:read",
    ("GET", "/verifications/{verification_id}/proofing"): "verification:read",
    ("GET", "/verification-profiles"): "verification:read",
    ("GET", "/principals/{principal_id}/verification-assertions"): "verification:read",
    ("GET", "/principals/{principal_id}/assurance"): "verification:read",
    ("POST", "/presentations"): "presentation:request",
    ("GET", "/presentations/{presentation_id}"): "presentation:request",
}


def partner_may_call(method: str, route: str | None, scope: frozenset[str]) -> bool:
    """`route` is the matched route template, never the raw path, so an id in the address cannot widen a match."""
    needed = PARTNER_ROUTES.get((method, route or ""))
    return needed is not None and needed in scope
