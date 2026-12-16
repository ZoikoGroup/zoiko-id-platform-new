# CR-195: one operator can run governed mode (`ZID_OPERATOR_SINGLE_APPROVER`)

Status: built 15 Dec 2026. Target: DEC-F4 (operator access: just-in-time, dual control), ZID-SEC-001 sections 11 to 13, ZID-COM-001 sections 6 and 12. Builds on CR-035 (direct mode) and on the single-operator work in `d07b288e`.

Source: owner instruction. A small team that runs the platform with one operator account must be able to use governed mode end to end: request, approve, activate and review its own actions, with every step taken and recorded.

## Gap

Direct mode (CR-035) removes the access request altogether. Governed mode could not be run by one person: 62 of the 102 capabilities need two approvers, an approver may not approve their own request or decide twice, a break-glass use cannot be reviewed by its requester, and 18 separation-of-duties rules refuse one account both sides of a maker/checker pair. The database repeats several of these as CHECK constraints and triggers, and some tables key a signature on the signer (one row per person per release, pack or policy).

## Change

Setting `ZID_OPERATOR_SINGLE_APPROVER` (default off). Either it or `ZID_OPERATOR_MODE=direct` turns on `single_operator.enabled()`, the switch the "a different person" rules already read. Only direct mode also holds every capability without a request (`direct_mode()`).

With the setting on, in governed mode:

- **Requests, approval and activation stay manual.** A request needs one approval (`required_approvals` is 1), taken by the same operator, then activated by the requester. A request already waiting for two approvals needs one once the setting is on.
- **Self-approval, a repeat decision and "the approver holds the same capability" are not refused.** The APPROVER and REVIEWER roles are authorization boundaries and are still required, as is the REQUESTER role.
- **Separation of duties.** The 13 maker/checker rules yield. The five concentration rules stay: production admin, evidence admin, key admin and security policy are never held together, and key admin is never held with evidence admin, delete with evidence, export with evidence, or support with tenant authority.
- **Break-glass** stays an emergency path (step-up, justification, E3 evidence, short expiry, Security alert, mandatory review). The requester may complete the review.
- **Where the database insists on a different person** the second person is recorded as a stand-in and the real operator stays the requester, author and actor in the event and the audit record. One fixed stand-in (`DIRECT_APPROVER`, CR-035) where one other person is needed; one stand-in per signing role (`single_operator.for_role`) where a table keys a signature on the signer or an author may not sign: market releases (gate evidence and approvals), policy packs, KYB market policies, screening release gates. A real different person is always recorded as themselves in the access flow.
- Other rules that checked "a different person" now yield with one operator: the quote and order activation, post-incident item verification, a screening appeal, and the two approvers a monitoring watch needs.
- Commercial approvals follow the new switch. The auto-approval that direct mode does in one step (a price saved as approved, a case finalised in the same step) stays direct-only.
- `GET /operator/capabilities` and `GET /operator/profile` report `single_approver`. The Operator Console keeps its Operator plane menu in governed mode and words the screens to match.

## Changed on purpose: break-glass no longer skips the customer's lockbox

Before, break-glass on a capability that reads customer data (`tenant.data.read`, `prod.db.breakglass`) skipped the customer's lockbox and reported `lockbox_bypassed`. It is now refused with `BREAK_GLASS_LOCKBOX_REQUIRED` when the tenant's policy requires the lockbox (the default), in every mode. The operator requests normal access, which asks the customer. This is a tightening that applies whether or not the single-approver setting is on. `lockbox_bypassed` is now always false. The console no longer offers those capabilities in the break-glass dialog.

## Stays as it was

| | |
|---|---|
| Sign-in and fresh step-up (AAL-Z3) on every operator action | unchanged |
| Operator profile and security state; region and jurisdiction rules | unchanged |
| Customer lockbox, and the customer's own approval of access to their data | unchanged, and stricter for break-glass |
| Hard pricing blocks (a quote below its floor is never approved), the finance policy signatures, spend caps | unchanged |
| Customer-side two-person flows (Authority & Approvals, agent governance, privacy, onboarding, residency, tenant policy releases, evidence holds, commercial commitments, provider routing, applicant-versus-reviewer rules) | unchanged: the setting is never set for customer-side flows |
| Evidence, the change log and the audit record | every step under the operator's own name |
| Stale or never-released sanctions list makes screening unavailable, never clear | unchanged |

## Not covered, on purpose

- A market's IDV alternate route that asks for two distinct reviewers (`idv_policy`, `idv_decision`) is a per-market rule in the policy file, not Zoiko's operator workflow. It still asks for two reviewers. Change the market policy to change it.
- Capabilities that read customer data are never opened without the lockbox, with or without the setting.
- KYB case review already takes one reviewer's ruling in every mode (`single_reviewer=True` in `kyb_cases.py`, from the earlier single-operator work). Not changed here.

## Deployment

| | |
|---|---|
| local, test, dev | `ZID_OPERATOR_SINGLE_APPROVER=true` is enough |
| any other environment | also `ZID_OPERATOR_DIRECT_ACK=accept-no-dual-control`, or the cell refuses to start (same acknowledgement as CR-035) |

The cell logs a warning at start-up. Governed mode without the setting is unchanged. The rehearsal stack in `deploy/local-prod` still runs direct mode; to rehearse governed mode with one operator, remove `ZID_OPERATOR_MODE: direct` and set `ZID_OPERATOR_SINGLE_APPROVER: "true"` for the cell and the operator console.

## Risk

This gives up the second pair of eyes on operator-plane work. The audit trail still names the person at each step, but nothing independent checks it. One account can, one at a time, hold production, key, evidence and security-policy powers. A customer, auditor or regulator who relies on dual control on the operator plane would not accept this setup. Choose it per environment and revisit it when a second operator exists. Changing the stand-ins or removing the acknowledgement needs a new change request.

## Tests

- Unit (`test_single_approver.py`): approver, reviewer and separation-of-duties rules with and without the setting (every rule is checked against the concentration list), role checks always required, the switch and its acknowledgement, stand-ins distinct per role.
- PostgreSQL (`test_single_approver_pg.py`): one operator requests, approves and activates a two-person capability; governed mode without the setting still refuses self-approval; a pending two-approval request needs one when the setting is turned on; maker/checker capabilities may be held together and concentrated powers may not; break-glass review by the same operator with the setting and refused without; break-glass on customer-data capabilities refused with and without the setting and nothing is granted; ordinary customer-data access still waits for the lockbox. The approval and review rows hold the stand-in and the audit records exist.
- PostgreSQL (`test_single_approver_roles_pg.py`): one operator takes a market release from draft to launched through the database's own rules, and the database still refuses the real author approving it.
- Console (`approval-copy.test.tsx`): the screens say a second person is needed in governed mode and that you may approve your own requests with the setting, and never say the lockbox is skipped.
- The existing governed and direct-mode PostgreSQL tests (`test_operator_access_pg.py`, `test_operator_direct_mode_pg.py`) pass unchanged.
- HTTP end to end (`test_single_approver_http_pg.py`, real Postgres): one operator requests, approves, activates, breaks glass (concentration rule still refuses it while `key.admin` is held) and completes the review over the API; the pending list shows their own requests; a customer-data break-glass returns 403 `BREAK_GLASS_LOCKBOX_REQUIRED`; ordinary customer-data access returns 403 `LOCKBOX_APPROVAL_REQUIRED` until the customer approves; the audit events name the real operator and carry `self_approved`.

## Follow-on fixes found in review

Screening-gate rescind no longer compares the stand-in signer with the real operator; a case may be self-resolved; quote approvals use one stand-in per signing role; the commercial override form drops its second-person field; the `operator_access.approved` event names the real approver; `BREAK_GLASS_LOCKBOX_REQUIRED` maps to 403.

## Second sweep of the database's different-person rules

Every operator-reachable write that a different-person rule or a one-signature-per-person key guards was traced. Fixed: Trust Center availability validation and claim review (one stand-in per role), finance policy signing and finance request decisions, the pricing page signature (one operator signs Founder and CCO), family rate-card and market-matrix approvals, and plan-offer approval. Tested on real Postgres in `test_single_approver_commercial_pg.py`. Customer-side flows were left as they were.
