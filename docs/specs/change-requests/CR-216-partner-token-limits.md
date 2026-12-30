# CR-216: a partner app's token for a signed-in person is limited to listed routes

Status: built, not deployed. Found during SSO step A0, 30 December 2026. Target: ZID-AUTH-001 §6.2-6.3.

## Cause

A partner app's token was not limited by which app it was issued to. A partner app should reach only what it was
granted.

## Change

- A token with an identity session, issued to a client that is not first-party, may call only the routes named in
  `zid_platform/partner_access.py`, each with its scope. Everything else answers 403 `SCOPE_INSUFFICIENT`.
- A first-party client may not use token exchange on such a token, so the limit cannot be removed that way.
- Unchanged: Zoiko's consoles (first-party) and machine clients (`client_credentials`, no identity session).

## Behaviour changes

- A partner app's user token reaches only the listed routes.
- Under `verification:read` and `verification:execute`, ID photos, media, reviews, budgets, adapters, bulk
  verification and verified claims are no longer reachable with a partner app's user token.
- A new route meant for partner apps must be added to the list.

## Before release (deploy team)

Run on the live cell database and confirm that every console and operator client is `first_party = true`; a console
marked `false` would lose access:

    SELECT client_id, first_party, status, grant_types, scopes FROM authn.oauth_client ORDER BY first_party, client_id;

Rows with `first_party = false` and `authorization_code` in `grant_types` are the existing partner apps this affects.
