# CR-177: A signed, single-use grant for every read of the access readiness agent

Status: built 1 Dec 2026 (uncommitted). Design: `docs/specs/daara-remaining-design.md` item 5, in the form that does not need the separate runner. Item 4 (the runner service) is NOT built; see the end.

**Problem.** Each read of the agent (a page of mandates, an agent identity, a page of agents) was authorised in-process and logged as a policy decision. Nothing a reviewer could verify later proved that this exact read was allowed for this exact run.

**Change.** Migration `access_readiness_0006` adds `agent.access_review_read_grant` (row-level security; after issue only the redemption and the result digest move, once each; never deleted). `application/read_grants.py`:
- `issue` records and signs one grant for exactly one read: tenant, run, tool, resource, page and the SHA-256 of those arguments, valid for 120 seconds, signed with the cell's `set` key ring.
- `redeem` serves the read only when the signature verifies (a rotated-out key still verifies inside its window), the audience is the read server, the tenant, run, tool and the digest of the read actually about to run match, it has not expired, and its id has never been redeemed (a row updated once). A grant for another run, page or company, one used twice, a missing, forged or foreign-key grant: refused before anything is read.
- After the read, every redeemed grant of the run holds the digest of what the read returned. The run's evidence gains a `read_grants` entry listing, per read, the grant id, the arguments digest and the result digest (never a token). The receipts must agree with the ledger of allowed reads; a mismatch raises the existing mandatory evidence-integrity alert.

**Where it applies.** In the API process (the cell's `set` ring) and in the worker (`process_set_keyring`, built once, same key rules as the API). A process with no key source goes without and reads are authorised in-process as before; nothing is invented. The existing policy decision rows stay as the human-readable ledger.

**Tests.** `test_access_readiness_read_grants_pg.py` (4); the evidence order test now expects `read_grants` after `metadata_read`.

**Not built: item 4, the separate attested runner service.** It needs the run to be split into phases (preflight and lease, read, finish) so a runner with no database credential can claim a run, read through the API under these grants, and post a result that the cell re-checks by recomputing it; a lease with a lost-run sweep; an attestation gate on the runner's image; and a runner process and image. It also waits for two owner decisions in the design: where the runner runs first (D-D1) and the attestation level it must hold (D-D2). Without them the gate would be a guess, and it cannot be tested end to end without a deployed attestor.
