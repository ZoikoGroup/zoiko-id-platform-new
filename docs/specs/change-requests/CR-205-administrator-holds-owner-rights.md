# CR-205: Administrators hold what the Owner holds

Date: 2026-12-27. Status: built, not committed, not deployed. Owner decision: Owner and Admin have all access by
default; the Owner does not have to give approval access to an Admin.

## Change

- An Administrator is issued every action the Owner holds, as child grants of the Owner's own grants: on accepting the
  invitation, and by the worker's top-up step for existing Administrators and for actions added later. This includes
  `commercial.payment.manage`, which was owner-only (replaces that part of CR-034). Approving has no money limit.
- An Administrator may vote in company approval cases wherever an Owner may. Platform approvals are unchanged.
- Administrators also count as an Owner for: commitment and spend-limit decisions, onboarding owner approval and
  readiness, and taking back approval rights.
- The Owner can no longer "give approval rights" to an Administrator (they already hold them).
- **Removing a member or Administrator now revokes the grants handed down to them.** Before, the grants stayed.

## Unchanged

- Two-person rules: nobody approves their own request.
- Owners are removed only by the protected owner change, and the last Owner cannot be removed.
- An Administrator cannot pass grants on, so only the Owner can give approval rights to members.
- `config/roles/role-matrix.yaml` still shows the old Admin cells. It is report-only; a deployment that sets
  `ZID_ROUTE_MATRIX_ENFORCEMENT=ENFORCED` would still refuse Administrators those cells.

## Tests

Ruff and mypy pass. All unit tests and the approval, organization-claim and console component tests: 7,495 passed,
2 failed (a Hypothesis "input generation is slow" health check, and the existing module dependency-cycle test). The
component test suite was not run in full.
