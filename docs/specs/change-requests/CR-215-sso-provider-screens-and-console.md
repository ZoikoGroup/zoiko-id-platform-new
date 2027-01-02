# CR-215: Zoiko iD as SSO provider, screens, partner console and sample apps

Status: DRAFT, 30 December 2026 (Developer B). Source: ZID-WF-SSO-2026-12-30 v2.0 (screens U-01 to U-11, D-01 to D-10).
Sign-in engine records: CR-214 and CR-216. Contracts: `docs/specs/sso-contracts/` (C1 to C6, drafts).

Scope is OIDC only. SAML (D-05 and the SAML parts of U-01, U-07, U-08) is later.

## Screen map (from a code read, not a browser test)

State: Built = works for the wireframe's purpose. Partial = exists, needs changes. Missing = not in the repo.
"Waits" names the engine step the work depends on.

| Screen | State | Where it is today | What is missing | Waits |
|---|---|---|---|---|
| U-01 hosted sign-in | Built | `features/sso/start.tsx`, `app/(auth)/sso/start` (app name, publisher, continue), sign-in page unchanged | Resume after enrolling | |
| U-02 invitation enrollment | Built | `features/enroll/enroll.tsx`, `app/(auth)/enroll`, `join` | Resume of the SSO transaction after enrolling | A1 |
| U-03 recovery | Built | `features/recover/*`, `app/(entry)/recover` | Resume of the SSO transaction | A1 |
| U-04 step-up | Partial | Step-up exists (`/authn/step-up`, `check-action`) | Screen that says which app asked and why (acr_values is ignored today) | A engine |
| U-05 organization selector | Missing | Workspace picker only (`features/sign-in/workspace-picker.tsx`) | Context selector. P0 in the wireframes, postponed in the plans | Decision 1 |
| U-06 consent | Built | `features/consent/consent.tsx`: app name, publisher, a tick box per claim with the app's own reason | Lifespan of the agreement (C3) | |
| U-07 safe errors | Built | `features/sso/error-page.tsx`, `app/(auth)/sso/error`: fixed text per code, support reference | | |
| U-08 sign-out result | Built (part 1) | `features/sso/signed-out.tsx`, `/connect/endsession` route; says only what is true (Zoiko iD ended its own sign-in) | Per-app status list (C4) once back-channel logout exists | A5 part 2 |
| U-09 connected apps | Built | `features/account/connected-apps.tsx` at `/account/connected-apps`, in the navigation; shows app name, publisher and what each app can see | Data-an-app-may-keep wording | |
| U-10 sessions | Built | `features/account/sessions.tsx`, `app/(app)/account/sessions` | Per-app sessions (each app has its own `sid`) | A5 |
| U-11 access history | Missing | None | Timeline and alerts | A10 |
| D-01 partner organization | Built | `features/admin/team`, `organization` | Nothing for the pilot | |
| D-02 applications list | Built | `features/onboarding/applications-page.tsx` (environment and status filters) | Publisher, approval status | A (C2, C6) |
| D-03 create application | Partial | `oauth-clients.tsx` `CreateClient` (also used by Identity Providers, Applications tab) | Publisher name, sector, protocol branch | A (C2) |
| D-04 OIDC client config | Partial | `CreateClient`: type, return addresses, key pair maker, scopes, after-sign-out addresses, reason for email | Publisher, allowed-claims list beyond email (C2) | A (C2) |
| D-05 SAML SP metadata | Missing | None | Later | SAML |
| D-06 access policies, claims | Missing | None | Claim release per app | A4 |
| D-07 sandbox test page | Missing | Verify API has `test-lab.tsx`, not for OIDC | Scenarios using the sample apps' checks | A1 and later |
| D-08 production request | Partial | `features/admin/developers/go-live.tsx` (Verify API only) | An SSO version and the evidence fields (C6) | A (C6) |
| D-09 keys and certificates | Partial | Public key set is pasted at registration | Rotate and overlap | A |
| D-10 operator approval and suspension | Missing | Operator console has approvals, none for partner apps | Approve, reject, suspend, reinstate (C6); two-person rule | A (C6) |

## Findings

1. `ConnectedApps` was not mounted on any route (fixed 2 January 2027).
2. A domain page exists (`/admin/domains`, `features/onboarding/domains-page.tsx`) and is in the navigation list. Earlier notes said it was removed; this needs re-checking before D-01 and the production evidence rely on it.
3. A real sign-in with the local public sample app returns an ID token whose `sub` is the internal person id and which has no email (tested 30 December 2026). This confirms the per-app id (A3) and claims (A4) steps.
4. A self-registered sample app received a code with no consent page. Reason not yet known; ask Developer A.

## Work order (Developer B, real endpoints only)

1. B1 sample apps: kept outside the repository, in a separate local folder (not committed). The sign-in kit is `sdks/sign-in-node`.
2. `/sso/error` page (C5). No backend needed. DONE.
3. Mount connected apps (U-09) and improve its wording. DONE 2 January 2027.
4. `/sso/start` page, plus `/oauth2/sso/` in `bff.ts`, when A1 is on the shared branch. DONE.
5. B4 form fields, B6 approval screens, consent claims, sign-out page: when A's columns and endpoints are merged.

## Evidence the production request collects (for C6)

Contract reference and signed date; privacy notice address; data processing agreement signed (yes or no, reference); incident
contact (email, phone); security contact email; domain proof (manual check, reference recorded); reviewer, decision time and
reason (required for reject and suspend). Approval and suspension are by Zoiko staff in the operator console; the approver is
never the submitter. Reinstate is staff only.

## Open

- Source of domain proof; whether the existing domains page can serve it.
- U-05 (organization selector): P0 in the wireframes, postponed in the plans.
- Sample apps: whether they are committed to the repo (Developer B has kept them local).
