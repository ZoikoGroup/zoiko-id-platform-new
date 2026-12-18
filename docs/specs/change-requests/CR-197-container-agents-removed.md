# CR-197: Container agents removed

Status: built. Owner instruction, 18 December 2026: only registered agents that sign in with their own key are kept.

## Removed

- The machine API for workloads: trust domain, workload bindings, environment quarantine, attestation verification and `POST /v1/machine/workload-token`.
- The attestor service and `attestor_sync`, and `ZID_ATTESTOR_KEYS_FILE`.
- The Workload identity page and the container-image option of the Create agent page.
- The `workload` Compose profile, the VM `workload-identity` profile and their scripts, and the machine-token load harness (MACH-26 measured the removed route).

## Kept

- Database tables and migrations; no data is deleted.
- The machine module's binding, attestation and lease code, which no API can now feed. Access Readiness uses the API client path of the lease (CR-142).
- Build approval records, which API clients use. Image builds can still be registered (console and `register_build.py`), though nothing can now run one.
- Mesh identity settings and the local SPIRE profile.

## Effects

- Controls that rested on a runtime attestation of a container (MACHINE-001 section 9, DEC-F7 acceptance, MACH-26) are no longer offered. An agent proves only that it holds its key.
- Acceptance rows MACH-07, MACH-26, SEC-18, SVC-07 and AG1-AT07 lost their evidence and are back to NOT_STARTED.
- The response sheet, sign-off records, release plan and QA matrix still mention the removed tests or routes and need review.
