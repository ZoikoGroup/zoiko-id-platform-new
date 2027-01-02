# External SSO: contracts between the sign-in engine and the screens

Status: DRAFT, and it may change. Example data to build screens against. Built so far, behind `ZID_SSO_EXTERNAL_ENABLED`
(off by default): C1, the C5 redirect (`invalid_client`, `invalid_redirect`, `login_required`), and the app and publisher names
(an app registered before this shows its client id as its name). C3 is built: `GET` returns `app_name`, `publisher` and `claims`, `POST` takes an
optional `claims` list (left out: everything shown was allowed). C2's `allowed_claims` is the app's registered scopes. C6 is built (see below). The rest is not.

`/sso/start` must always send the person through `/sign-in` with `returnTo` set to the encoded `resume_path`, even when a session
already exists: an app that asked for a fresh sign-in (`prompt=login`, `max_age`) is refused otherwise.

Known limit: with company sign-in, the sign-in time can be the identity provider's own, so a request for a fresh sign-in can be
refused after a real one.

| File | Contract | Provided by | Used by |
|---|---|---|---|
| [c1-sign-in-transaction.json](c1-sign-in-transaction.json) | What the SSO start page reads | Sign-in engine | `/sso/start` |
| [c2-app-record.json](c2-app-record.json) | New fields on a registered app | Sign-in engine | Partner console |
| [c3-consent.json](c3-consent.json) | Consent request and decision (`claims` is new) | Sign-in engine | Consent page |
| [c4-sign-out-result.json](c4-sign-out-result.json) | Sign-out result | Sign-in engine | Sign-out page |
| [c5-error-page.json](c5-error-page.json) | Error page address and allowed codes | Sign-in engine | `/sso/error` |
| [c6-production-approval.json](c6-production-approval.json) | Production approval: evidence, actions and statuses | Sign-in engine | Approval screen (B6) |

C6 is built: a company submits the evidence for one app (`approval_status`), Zoiko staff approve or reject it (never the person who submitted it),
and staff can suspend an app at once, with a reason, and reinstate it. `application_status` is the app's own status: `ACTIVE`, `SUSPENDED` or
`RETIRED`. The listing of apps carries `approval_status` too. Approval is recorded and **not yet enforced**: an app that is not approved can still
sign people in. Suspension is enforced. The staff endpoints need the `sso.app.review` permission on `regulatory:*`. For the pilot the reviewer
checks the domain by hand and records a reference; an automatic DNS check comes later. Still open: whether company verification already covers
the domain, and what an unapproved app may do.

`environment` in C2 takes the registry's values. Of the C2 fields, only `publisher_name` has a database column so far.

Rules for the screens: show a fixed message for each error code, never text taken from the address; treat an unknown
code as `temporarily_unavailable`; show an app as signed out only when its status is `notified`.
