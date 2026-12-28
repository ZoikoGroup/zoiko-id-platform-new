# CR-199: Enterprise SSO and SCIM plan limits enforced

Status: built. Product owner request, 27 December 2026: a company on the free plan could add an identity provider and a SCIM source.

## Cause

Both features were checked in code, but under `ZID_COMMERCIAL_ENFORCEMENT`, which runs in `shadow` and only records.

## Plan counts (product owner, 27 December 2026)

| Plan | Identity providers | SCIM connections |
|---|---|---|
| Developer, Launch | 0 | 0 |
| Business | 1 | 1 |
| Scale | 2 | 2 |
| Enterprise | by contract | by contract |

Hard limits (migration `commercial_0053`); only an operator override adds more. SCIM now starts at Business (band C3), one band lower than ZID-ENG-DEC-008 prints. This differs from the price book
ZID-COM-PRC-001, which sells each connection at USD 49 a month with no included number: settle before the price book is approved.

## Enforcement for every plan feature (product owner, 27 December 2026)

- `ZID_COMMERCIAL_ENFORCEMENT=enforce` by default in the local rehearsal and the VM deployment.
- "Custom domain / hosted brand theme" and "Custom event streams / SIEM integrations" are no longer plan features: removed from the feature rules, with no check on domain verification, brand theme, stream creation or the audit export feed.
- The band matrix stays REPORT_ONLY, so the plan table (`commercial.plan_capability`) decides where a feature has a catalogue capability.

## Changes

- `ZID_SSO_SCIM_PLAN_ENFORCEMENT` (inherit, off, shadow, enforce). The local rehearsal and the VM deployment default to `enforce`.
- Refused without the plan: adding an SSO connection or trust anchor, switching one back on, turning on IdP-initiated sign-in, adding or resuming a SCIM source, adding or resuming a directory sync.
- `GET /v1/entitlements/effective` returns `enforced` per feature, so the console's lock and notice match what the server does.

## Not changed

- What a company already has keeps working (design 4.2): sign-in through an existing connection, SCIM requests (including removing people), directory sync runs, secret and key rotation, settings edits.
- Disable, suspend, pause and removal are never behind a plan check.
