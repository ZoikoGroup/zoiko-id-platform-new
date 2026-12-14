# CR-193: administrators manage Verify API applications, and owners' scope changes apply at once

Status: built 14 Dec 2026. Target: Verify API developer console (ZID-EXT-IDV-001, ZID-CP-WF10).

Source: owner instruction ("give the full permission for admin also"). Supersedes CR-149 on who may manage applications and credentials.

## Change

- **`verify_api.application.manage`** is now in the administrator list. Administrators create and govern applications and credentials, live ones
  included, and ask for and approve scope changes, as the owner does. Step-up sign-in for this action is unchanged.
- **Where one approver is enough** (`ZID_VERIFY_SINGLE_APPROVER`): an owner's own scope change applies at once. An administrator's change waits for
  Approve, which they or the owner may press.
- **Where two people are required** (the setting off): nothing applies at once, and a proposer cannot approve their own change.
- **Display**: the application list and detail show the scopes in force, and the history counts a single approval where it is enough.
- Review-case and fraud-graph duties (CR-167, CR-168) are unchanged: the owner still grants them separately.

## After deploying

Existing companies need their grants re-issued (`entrypoints/refresh_admin_grants.py`) before administrators hold the permission.
