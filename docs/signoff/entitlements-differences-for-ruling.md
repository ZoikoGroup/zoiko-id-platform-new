# Plan table against the record: the 43 differences, grouped for ruling

Generated 1 Dec 2026 from the live reconciliation (`reconcile` over the band matrix and the Commercial Estate, as the `entitlement_report` entrypoint lists it). This is a decision aid: **nothing here is approved or applied**. The record says the Estate stays authoritative until the owners say otherwise, so "keep the Estate" is the no-change option in every group. Item 3 of `entitlements-owner-pack.md` is closed only when the owners rule on every group and `band_matrix_enforcement` is set to ENFORCE.

| Group | Rows | Question | Suggested default |
|---|---|---|---|
| A | 2 | Two baseline rights listed as Enterprise contract items | Keep the Estate |
| B | 12 | Enterprise: the record says included, the Estate says by contract | Keep the Estate |
| C | 12 | Identity, company and authority verification: the record says included, the Estate says qualified | Keep the Estate |
| D | 5 | Developer sandbox: the record says included, the Estate says sandbox only | Keep the Estate |
| E | 11 | The Estate gives MORE than the record on Developer, Launch and Business | Change the Estate |
| F | 1 | SCIM on Scale: the record says included, the Estate says paid add-on | Keep the Estate |

## Group A: Two baseline rights listed as Enterprise contract items (2)

**Suggested default.** Keep the Estate and say so in the record. The resolver never gates a baseline right whatever the catalogue says, so no customer loses anything; only the label differs.

**The other way.** Change the bands (note the two rows as contract-priced for support, not for the right itself).

| Feature | Plan | The record says | The Estate says |
|---|---|---|---|
| MFA, passkeys, session protection | Enterprise (C5) | always included | by contract |
| Secure account registration, recovery | Enterprise (C5) | always included | by contract |

## Group B: Enterprise: the record says included, the Estate says by contract (12)

**Suggested default.** Keep the Estate. Enterprise is sold by contract, so "included" reads as "included in the contract". Change the record's wording for the C5 column.

**The other way.** Change the bands for column C5 to the contract mark.

| Feature | Plan | The record says | The Estate says |
|---|---|---|---|
| Advanced delegation workflow templates | Enterprise (C5) | included | by contract |
| Advanced evidence export and analytics | Enterprise (C5) | included | by contract |
| Agent mandates and scoped delegation | Enterprise (C5) | included | by contract |
| Agent / workload identities | Enterprise (C5) | included | by contract |
| Custom credential schemas / trust policies | Enterprise (C5) | included | by contract |
| Custom data retention configuration | Enterprise (C5) | included | by contract |
| Enterprise SSO (SAML / OIDC federation) | Enterprise (C5) | included | by contract |
| SCIM automated provisioning | Enterprise (C5) | included | by contract |
| Tenant policy automation + approval routing | Enterprise (C5) | included | by contract |
| Basic verifiable credential issuance | Enterprise (C5) | included | by contract |
| Credential verification / validation | Enterprise (C5) | included | by contract |
| Service identities (M2M) management | Enterprise (C5) | included | by contract |

## Group C: Identity, company and authority verification: the record says included, the Estate says qualified (12)

**Suggested default.** Keep the Estate. These run on vendor routes that are not released (the catalogue marks `idv_kyb` as not released), so nothing can be promised as included yet. Change the record's mark to qualified for C2 to C5.

**The other way.** Change the bands for C2 to C5 to a new mark "qualified".

| Feature | Plan | The record says | The Estate says |
|---|---|---|---|
| Authority/representative verification | Launch (C2) | included | qualified (vendor route, not released) |
| Authority/representative verification | Business (C3) | included | qualified (vendor route, not released) |
| Authority/representative verification | Scale (C4) | included | qualified (vendor route, not released) |
| Authority/representative verification | Enterprise (C5) | included | qualified (vendor route, not released) |
| Human ID proofing orchestration | Launch (C2) | included | qualified (vendor route, not released) |
| Human ID proofing orchestration | Business (C3) | included | qualified (vendor route, not released) |
| Human ID proofing orchestration | Scale (C4) | included | qualified (vendor route, not released) |
| Human ID proofing orchestration | Enterprise (C5) | included | qualified (vendor route, not released) |
| Organization onboarding / KYB workflow | Launch (C2) | included | qualified (vendor route, not released) |
| Organization onboarding / KYB workflow | Business (C3) | included | qualified (vendor route, not released) |
| Organization onboarding / KYB workflow | Scale (C4) | included | qualified (vendor route, not released) |
| Organization onboarding / KYB workflow | Enterprise (C5) | included | qualified (vendor route, not released) |

## Group D: Developer sandbox: the record says included, the Estate says sandbox only (5)

**Suggested default.** Keep the Estate. A developer sandbox is not production use. Change the record's C1 mark to sandbox.

**The other way.** Change the bands for C1 to a sandbox mark.

| Feature | Plan | The record says | The Estate says |
|---|---|---|---|
| Authority/representative verification | Developer (C1) | included | sandbox only |
| Basic verifiable credential issuance | Developer (C1) | included | sandbox only |
| Credential verification / validation | Developer (C1) | included | sandbox only |
| Human ID proofing orchestration | Developer (C1) | included | sandbox only |
| Organization onboarding / KYB workflow | Developer (C1) | included | sandbox only |

## Group E: The Estate gives MORE than the record on Developer, Launch and Business (11)

**Suggested default.** A real commercial decision. Suggested default: change the Estate to match the record, because the higher plans exist to carry these features. Before that, check which customers use them on the lower plans: tightening removes access they have today.

**The other way.** Keep the Estate and change the record to say they are included lower down (a giveaway, and it weakens the case for upgrading).

| Feature | Plan | The record says | The Estate says |
|---|---|---|---|
| Advanced delegation workflow templates | Launch (C2) | not included | included |
| Advanced evidence export and analytics | Developer (C1) | not included | included |
| Advanced evidence export and analytics | Launch (C2) | not included | included |
| Custom credential schemas / trust policies | Launch (C2) | not included | metered |
| Custom data retention configuration | Developer (C1) | not included | included |
| Custom data retention configuration | Launch (C2) | not included | included |
| Custom data retention configuration | Business (C3) | not included | included |
| Custom organization roles / permission models | Developer (C1) | not included | included |
| Custom organization roles / permission models | Launch (C2) | not included | included |
| Tenant policy automation + approval routing | Developer (C1) | not included | included |
| Tenant policy automation + approval routing | Launch (C2) | not included | included |

## Group F: SCIM on Scale: the record says included, the Estate says paid add-on (1)

**Suggested default.** Keep the Estate. SCIM connections are priced per connection in the overage table; making one included on Scale needs a price decision.

**The other way.** Change the Estate to include SCIM on Scale (and give up the per-connection fee there).

| Feature | Plan | The record says | The Estate says |
|---|---|---|---|
| SCIM automated provisioning | Scale (C4) | included | paid add-on |

## Ruling

| Group | Ruling (keep the Estate / change the Estate / change the bands) | Ruled by | Date |
|---|---|---|---|
| A |  |  |  |
| B |  |  |  |
| C |  |  |  |
| D |  |  |  |
| E |  |  |  |
| F |  |  |  |
