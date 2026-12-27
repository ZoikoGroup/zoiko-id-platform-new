# CR-200 — Shadow and pilot run without data analysis

Owner decision, 27 December 2026: onboarding keeps the read-only mode and no longer analyses collected
traffic before moving on.

## What changes
- **Shadow** still answers the application with `EVALUATE_ONLY`; the incumbent system still decides.
- No shadow observation is written. `platform.shadow_observation` and its old rows stay; nothing reads them.
- The exit criteria are removed: question count, context coverage, false allows, mismatch rate and p95
  latency. Starting the pilot needs only the second-person (or owner) approval, as before.
- The pilot's false-allow gate is removed. The rehearsed rollback is still required before launch.
- The onboarding page no longer shows the shadow progress or pilot readiness panels.
- `incumbent_decision` on `/access/v1/evaluation` and `exit_criteria` on the plan are still accepted, so
  existing callers are not refused, and are not used.

## Unchanged
Enforcement rules: pilot scopes, the DENY for an obligation the application cannot enforce, and the DENY
for a risk 2 or 3 request with missing context.

## Consequence
A company can start enforcing without Zoiko iD's answers ever having been compared with its current
system, so a wrong policy is first noticed when it blocks or allows a real request.

ZID-OVERLAY-001 acceptance items **OVL-19** (shadow records both outcomes) and **OVL-20** (a false allow
blocks pilot and launch) are no longer met. Their rows in `docs/traceability` have not been re-graded.
