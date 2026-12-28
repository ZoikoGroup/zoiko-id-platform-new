# CR-209: The onboarding pilot is read only (R0)

Status: built, owner request. Changes ZID-OVERLAY-001 §19.

## Change
A pilot stage covers risk R0 and nothing above it. Adding a stage above R0 is refused, and a stage
above R0 that was planned earlier can no longer be enforced. The console no longer offers a risk
choice or a stage name.

## Consequence
In `contracts/action-catalog/actions.yaml` only `public_metadata.read` and `preferences.update` are
R0. Application actions, including most reads, are R1 or higher and stay EVALUATE_ONLY during the
pilot. They are first enforced at launch (ACTIVE), so the pilot does not rehearse their enforcement.

## Unchanged
Approvals, rollback, the rollback-tested gate before launch, and enforcement after launch.
