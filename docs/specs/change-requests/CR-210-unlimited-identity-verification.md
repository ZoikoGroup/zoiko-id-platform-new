# CR-210: Unlimited identity verification for a chosen company

Date: 28 December 2026. Status: built. Requested by the product owner for Zoiko's own projects.

## What it does
An operator sees every company whose company verification is complete (Operator Console > Identity verification > Unlimited access) and can give one of them unlimited identity verification with a reason, and can take it away again.
There is no end date and no limit on the number of checks.

While it is in force the company is not charged: the monthly settlement skips it for every month the access touched, it needs no paid plan to open production, and it cannot buy one. Its own screens say
"Unlimited". Usage and results are recorded and shown as for any company. The company check, sandbox checks, go-live decision, consent and verification rules are unchanged.

## Security
- Grant, take away and list need an operator with an approved, unexpired `commercial.billing.manage` capability. **One operator is enough** (no second approver): the control is the permanent record of who,
  when and why, in `verify.unlimited_access` (rows are never deleted).
- **New read access:** migration `tenant_0020` adds a SELECT-only policy on `platform.tenant`, used while `app.tenant_directory_scope = 'operator'`, so the operator list can name companies. It covers that
  one table (no members, roles or configuration) and is set only by `tenant.ports.company_directory`. As with the other operator scopes, the setting is made by application code, not by the database role.

## Not included
No notice to the company when access is given or ends, and no change to platform plan features (SSO, agents). The list checks each company in turn, which is
fine for hundreds of companies, not for many thousands.

## No limits, and what happens after it is taken away

There is no monthly figure, cap or expiry (migration `verify_api_0032`).

- When unlimited access is taken away and the company has no paid plan, no new live check starts (`PRODUCT_NOT_ENTITLED`). The same "paid plan" test as go-live is used. Sandbox checks, earlier results and sessions already started are not affected. A company never given unlimited access is not affected.
