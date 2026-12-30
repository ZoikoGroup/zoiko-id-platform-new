# CR-214: Zoiko iD as SSO provider, sign-in engine: decisions, route map and contracts

Status: PROPOSED, awaiting CTO sign-off (SSO step A0), 30 December 2026. Source documents: ZID-GA03-SSO-002 v1.0 and
ZID-WF-SSO-2026-12-30 v2.0. Developer B's records are CR-215; the partner-token limit is CR-216.

## Route map (from a code read, not a conformance test)

| Route | State | Gap |
|---|---|---|
| GET /.well-known/openid-configuration | Built, public | Advertises the `api.` host for sign-in; `subject_types_supported` is `public` |
| GET /oauth2/jwks | Built, public | The documents suggest /.well-known/jwks.json; their paths are provisional |
| GET /oauth2/authorize | Partial | No sign-in page for a signed-out person; same company only; `acr_values` ignored |
| POST /oauth2/token | Built | |
| GET /oauth2/userinfo | Partial | Returns the internal person id and tenant id only |
| POST /oauth2/revoke, /par, /introspect | Built | |
| GET/POST /connect/endsession | Missing | No RP-initiated or back-channel logout |
| GET /saml2/metadata, GET/POST /saml2/sso | Missing | SAML exists only for inbound sign-in |

## Settled facts

- Company SSO keeps `returnTo` (auth-bff `beginAuthorization` and its callback).
- The confirmed email is the person's security contact in the communication module (`contact_directory.principal_address`).
  No reliable display-name source was found; settle it before the `name` claim (step A4).
- Accounts are per company. Inviting people from another company needs a new design.
- Local database: the consoles are first-party; self-registered applications are not.

## Decisions to sign

| # | Decision | Recommended |
|---|---|---|
| 1 | Who can sign in to a partner app first | The partner company's own members |
| 2 | Sign-in address | Issuer stays on `api.`; `authorization_endpoint` moves to `app.` |
| 3 | User id given to apps | Random per app sector and person; own `sid` per app |
| 4 | Third-party access tokens | Open: opaque, or a pairwise id the server maps back. Must cover `sub`, `sid` and `tenant_id` |
| 5 | Client secrets | Keep refusing them |
| 6 | Sandbox | Open: separate issuer, or environment check |
| 7 | Signing keys | The database now (as the VM setup does today); KMS before public release |
| 8 | SAML in the first release | Open |
| 9 | Release switch | `ZID_SSO_EXTERNAL_ENABLED`, off by default |

## Contracts between Developer A and B (example JSON)

C1, sign-in transaction. `authorize` redirects to `/sso/start?request=<ref>`; `GET /oauth2/sso/{ref}` answers:

```json
{"client_id": "payroll-3f9a21c4", "app_name": "ACME Payroll", "publisher": "Acme Ltd", "workspace": "acme",
 "resume_path": "/oauth2/authorize?client_id=payroll-3f9a21c4&sso_txn=<ref>", "expires_at": "2026-12-30T10:10:00Z"}
```

C2, app record (new OAuth client columns):

```json
{"sector_id": "acme.example", "environment": "TEST", "lifecycle_status": "DRAFT", "publisher_name": "Acme Ltd",
 "post_logout_redirect_uris": [], "backchannel_logout_uri": null, "allowed_claims": ["email"], "claim_purposes": {"email": "Send payslips"}}
```

C3, consent. `GET /oauth2/consent/{ref}` adds the first object; `POST` accepts the second:

```json
{"app_name": "ACME Payroll", "publisher": "Acme Ltd", "claims": [{"name": "email", "required": false, "purpose": "Send payslips"}]}
{"decision": "approve", "claims": ["email"]}
```

C4, sign-out result:

```json
{"session_ended": true, "apps": [{"name": "ACME Payroll", "status": "notified"}, {"name": "ACME HR", "status": "unknown"}]}
```

C5, error page: `/sso/error?code=<code>&ref=<support id>`. Codes: `invalid_client`, `invalid_redirect`, `access_denied`,
`login_required`, `interaction_required`, `temporarily_unavailable`, `region_blocked`.

C6, production approval ([example](../sso-contracts/c6-production-approval.json)): actions submit, approve, reject, suspend,
reinstate; a reason is required to reject or suspend. Evidence: contract reference and signed date, privacy notice URL, DPA
(yes/no and reference), incident contact, security contact email, domain proof, reviewer, decision time. Zoiko staff approve
in the operator console (never the submitter); only staff suspend (with a reason, effective at once) or reinstate. Pilot domain proof is a
manual check with a recorded reference; DNS later.

## Step A3, partly built

A newly registered sign-in app is `pairwise`: its ID token and `userinfo` carry a random `sub` per sector and, in the ID
token, its own `sid`; `userinfo` leaves out `tenant_id`. Apps registered before stay `public`, so no existing account
breaks. Whoever builds editing of `sector_id` must prove the sector is the app's own: apps of one sector share ids.

Not done until decision 4: the access token still carries the internal `sub`, the shared `sid` and `tenant_id`, and an
app can decode it. `/principals/{principal_id}/...` also takes the internal id, which a pairwise app no longer receives.
No real partner before this is settled, and none that is still `public`.

## Step A4, part 1: email and consent details

An app registered with the `email` scope gets `email` from `userinfo` only (never inside a token), while the live consent
includes it. `email_verified` is always `false`: an inviter can set the address, and the record does not say who proved
it. A declined claim is remembered. `GET /oauth2/consent/{ref}` adds `app_name`, `publisher` and `claims`; `POST` takes
an optional `claims` list. C2's `allowed_claims` is the registered scopes; there is no second column.
Left for later: `name`/`profile` (no source), `amr`, `acr_values`, RS256.

## Still open

- C6: the addresses, and whether company verification already covers the domain.
- Deploy team: which third-party clients exist on live (query in CR-216).
