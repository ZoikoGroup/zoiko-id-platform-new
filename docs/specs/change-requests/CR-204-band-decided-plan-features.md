# CR-204: Paid features that the free plan could still use

Date: 2026-12-27. Status: built, not committed, not deployed.

## Problem

Six features in `capability-bands.yaml` share a Commercial Estate capability with a free feature (`organizations`,
`consent_receipts`, `policy_engine`, `credential_issue_verify`, `audit_export`). The band matrix is `REPORT_ONLY`, so
the Estate's plan table decided, and lower plans could use them.

## Change

- A feature may now set `band_decides: true`. Its band then refuses on its own, whatever `band_matrix_enforcement` says.
  A live operator grant on its capability still allows it.
- Set for:

  | Feature | First plan |
  |---|---|
  | Custom organization roles | Professional |
  | Advanced delegation templates | Professional |
  | Policy automation and approval routing | Professional |
  | Custom credential schemas / trust policies | Professional |
  | Advanced evidence export | Professional |
  | Custom data retention | Scale |

- Bulk evidence export now has the same plan check as single export.
- `contracts/openapi/public/evidence.json` and `onboarding.json` regenerated (they were behind earlier changes).

Only new work is refused. What a company already created stays, and removal routes are not plan-checked.

## Not changed

- Service identities stay available on the free plan.
- Credential configurations (`POST /v1/credential-configurations`) are not plan-checked; only issuer trust is.
- No upgrade notice for custom roles or delegation templates, which are tabs on the Team page.

## Tests

Unit tests and the affected component tests: 7,430 passed, 2 failed. The contract drift failure is fixed by the
regeneration above (rerun passed). `test_no_module_joins_a_dependency_cycle_including_function_level_imports` still
fails; this change adds no module dependency. The full backend suite was not run.
