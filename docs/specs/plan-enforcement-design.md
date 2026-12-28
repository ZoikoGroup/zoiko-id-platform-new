# Plan restrictions in production

Status: slices PE-1 to PE-7 built, 14 December 2026. Enforcement is not switched on anywhere by them. Written for the product owner, Commercial and the engineers who will build it.

## 1. Goal

A company can use what its plan includes. It is told, before it tries, what needs a higher plan. Switching this on in production must not break a company that is working today.

## 2. What exists today

| Piece | State |
|---|---|
| Feature checks | Every plan feature is checked in code, included in every plan, or limited its own way. A unit test (`test_plan_feature_coverage.py`) keeps it so. |
| Modes | `off`, `shadow` (record only, the default and what the server runs), `enforce` (refuse). |
| One company at a time | An operator can set a single company to ENFORCE. This can only make it stricter. |
| Exceptions | Operator overrides can grant a capability to one company, with a live period. |
| Production applications | Own switch, `ZID_PRODUCTION_LIMIT_ENFORCEMENT`. |
| Enterprise SSO and SCIM | Own switch, `ZID_SSO_SCIM_PLAN_ENFORCEMENT` (CR-199). |
| Usage numbers (people, sign-ins, decisions, machine grants) | Counted. None is a hard limit. |
| Compliance results (region, coverage) | Refused in every mode. A plan never overrides them. |
| No plan on record | The company is on Developer. |

## 3. What is missing

1. **Nobody can see who would be refused.** Shadow refusals are written to the server log only, so switching on `enforce` is a guess.
2. **Screens do not show the lock in advance.** A person fills in a form and then gets an error.
3. **New companies are not restricted by default** unless the whole deployment is switched.
4. **No agreed rule** for companies that already use features above their plan.

## 4. Design

### 4.1 What each limit does

| Kind | Over the limit | Why |
|---|---|---|
| Paid feature | Refused (402), naming the plan that has it | It was not bought |
| Production applications | Refused for a new one; existing ones keep working | Countable, and nothing stops running |
| Sign-ins, decisions, people, machine grants | Never refused; billed or followed up | Refusing a sign-in locks people out of their own company |
| SSO and SCIM connections above the included number | Refused (CR-199): Business 1 of each, Scale 2 of each, none below Business | Product owner, 27 December 2026 |
| Pause, emergency stop, revoke, reading and exporting your own records | Never restricted, on any plan or billing state | Safety and ownership are not paid features |

### 4.2 After a downgrade or non-payment

What was already made is kept and can be read, stopped, removed and exported. A feature the plan no longer includes stops accepting new work, including new runs by agents that rely on it. No route that removes, stops, revokes or exports is behind a plan check; `test_plan_gates_never_block_removal.py` holds this.

#### Unpaid and held accounts (CR-027)

| State | New paid extras | New applications, connectors, agents | New billable checks and credentials |
|---|---|---|---|
| Past due | Allowed | Allowed | Allowed |
| Restricted | Refused | Allowed | Allowed |
| Suspended, closing, or safety hold | Refused | Refused (`ACCOUNT_RESTRICTED`) | Refused (`ACCOUNT_RESTRICTED`) |

These apply in every enforcement mode: an account reaches them only by an operator's action or a configured overdue policy. Never held back: sign-in, revocation, recovery, export, audit evidence, sandbox checks, a person verifying themselves, re-verification, and agent credential rotation.

The worker moves overdue accounts only when `ZID_DUNNING_AUTOMATIC=true` (default off): past due after one day, restricted after `ZID_DUNNING_RESTRICT_AFTER_DAYS` (14). Rows in `commercial.dunning_policy` replace these. Suspension is never automatic unless such a row says so. Paying the overdue invoice returns the account to active.

Not covered: the credential verification APIs that check a presented credential (`/v2/credentials/verify`, rooms, engagement and issuer checks), and configuration changes in a closing account.

### 4.3 Rollout

The deployment stays in `shadow` until the last step.

| Step | What happens | Move on when |
|---|---|---|
| 1. Measure | Store each shadow refusal: company, feature, plan, first and last time, count. Operator screen and CSV. | Two full weeks of data |
| 2. Settle existing companies | For each company on the list: it buys the plan, or gets an override with an end date. | No unexplained company left |
| 3. New companies | A new setting marks every newly created company ENFORCE. | No support problems from new sign-ups |
| 4. Existing companies, in groups | The operator sets ENFORCE company by company, internal test companies first. Undo: remove that company's setting. | Each group is quiet for a week |
| 5. Deployment | `ZID_COMMERCIAL_ENFORCEMENT=enforce`. | Price book approved and steps 1 to 4 done |

### 4.4 Screens

- One shared "needs a higher plan" notice, used on every gated screen. It names the plan and links to Billing.
- Gated menu items and buttons show a lock with that notice. The server still decides; the screen only explains.
- A plan page listing each feature as Included, Add-on or Upgrade (the entitlements API already returns this).

### 4.5 When the plan cannot be read

A failure to read the plan must not stop sign-in or a safety action; no check sits on those paths. A paid feature keeps today's rule: refused in `enforce`, allowed in `shadow`. The production application limit allows. Every case writes an error log line starting `PLAN_UNREADABLE`; point the server's log alerting at that word.

## 5. Build order

| Slice | Content |
|---|---|
| PE-1 | Store shadow refusals, operator list and export |
| PE-2 | Shared notice and locks on gated screens |
| PE-3 | Setting that marks new companies ENFORCE |
| PE-4 | Tests that downgraded companies can still read, stop and remove |
| PE-5 | Alert when a plan cannot be read |
| PE-6 | Suspended and held accounts cannot start new work; overdue accounts move automatically when switched on |
| PE-7 | Locks on gated menu items and buttons |

PE-1 comes first: its data takes weeks to collect.

## 6. Decisions needed

| # | Decision | Proposal | Owner |
|---|---|---|---|
| 1 | Approve the price book | Required before step 5 | CFO, CCO |
| 2 | How long existing companies keep what they use | 90 days, by override | Founder, CCO |
| 3 | Extra SSO connections | Decided: refuse (CR-199) | Product |
| 4 | Do Verify API production applications count in the plan's number? | They do today; confirm, since it can block a Developer or Launch customer | Product, CCO |
| 5 | Days after a failed payment before new paid use is refused | 14 | CFO |

## 7. Done when

- A Developer company is refused each paid feature, with the plan named, and can still sign in, pause agents and export its records.
- A company with an override keeps the feature until the end date.
- A downgraded company's existing connections and applications still work.
- The operator can list every company that enforcement would refuse.
