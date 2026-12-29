# CR-211: Closure and Engineering Addendum (release gate sources, correction receipts)

Date: 29 December 2026. Status: built, not independently reviewed. Source: Zoiko iD Project Closure and Engineering Addendum (items A01 and A02).

## A01: a release gate is named with its governing document

"G3" means different things in different documents. A sign-off now names the source document, its revision and the gate (`tools/scripts/gate_refs.py`;
register of sources in `backend/config/release/gate-register.json`).

- An applicability record lists, per release, the source revision, gate code and criterion IDs, and the cell and evidence state it was written for.
- Refused: `GATE_SOURCE_REQUIRED` (bare gate), `GATE_CONTEXT_CHANGED` (cell or evidence moved), `GATE_MAPPING_UNKNOWN`, `GATE_APPLICABILITY_UNKNOWN`,
  `GATE_CONFLICT`, `GATE_NOT_MET`.
- `release_cell.py` has `--applicability` and `--gate-mode shadow|enforce`. The default is `shadow`: differences are printed and block nothing. Earlier
  signatures are not rewritten.

## A02: sending a correction is not proof it was applied

For Verify API results only.

- `POST /v1/verify-api/verification-sessions/{id}/application-receipts` and `GET .../application-state`: the customer states which decision revision it
  applied. Held as `PARTNER_ASSERTION`, never as something Zoiko observed.
- Only `APPLIED` for the current revision closes it. Older, unknown, future and contradicting receipts are kept (append-only) and close nothing.
- An operator can set a confirmation deadline and contract reference per application, and list overdue results. With no deadline the state stays
  `UNKNOWN` until confirmed. Migration `verify_api_0032`.

## Operator work list

Operator Console > Identity verification > **Corrections** (migration `verify_api_0033`, `verify.correction_followup`):

- Lists Verify API results replaced by a later decision, and results whose agreed confirmation deadline passed. An approval that no longer stands is marked "review access".
- An operator adds identity-check, Pass, credential or other corrections by hand; the platform does not detect them.
- Closing an item needs a note of what was done. It is kept with the operator and time, changes no result or access, and is not the customer's confirmation. Nothing is suspended automatically.
- Confirmation deadlines are set here.

The list is loaded when opened; there is no alert or email. Operators read one company at a time, so no table gained operator-wide read access.

## Related

- **Corrections and recipients (GDPR Art 19):** a rectification request now holds one open item per processor holding the person's data, closed only by
  that processor's acknowledgement. Sending the notice is still done by privacy operations. No event is published for this acknowledgement, because the
  event catalogue has none.
- **Restore (A02.5):** the restore drill now fails when a corrected Verify API result comes back at an older version
  (`tools/scripts/superseded_check.py`). For a real recovery from an older backup, run it against a list kept outside that backup.

## Reconciliation record

| Item | State | Where | Tests |
|---|---|---|---|
| A01 gate identity | built, shadow mode | `tools/scripts/gate_refs.py`, `release_cell.py` | `test_release_cell.py` (A01.1–A01.3) |
| A02 application receipt | built, Verify API only | `verify_api` receipt service, `verify_api_0032` | `test_application_receipts.py`, `test_verify_api_receipts_pg.py` (A02.1–A02.4) |
| Operator follow-up, access review | built, manual | `correction_service.py`, `verify-corrections.tsx` | `test_verify_api_receipts_pg.py` |
| Privacy recipient history | built for rectification; erasure already had it | `privacy/application/service.py` | `test_privacy_pg.py` |
| Restore keeps corrections | check built, no drill run with it yet | `superseded_check.py`, `restore_drill.sh` | `test_release_cell.py` (A02.5) |
| Corrections billed once | already covered (usage is counted per session) | `usage_service.py` | existing |
| Internal Group use at no charge | covered by CR-210 unlimited access | CR-210 | existing |
| Unresolved tax blocks paid activation | already covered | commercial | existing |

## Open: needs a person, not code

- Finance: an inconclusive result is not billed today; price book ZID-COM-PRC-001 1.0 (proposed, not ratified) counts it as chargeable. Unchanged.
- Release owner: confirm the register's `ZID-COM-CL-011` and `ZID-GLOBAL-FOOTER` entries (marked `to_confirm`; the IDs are engineering labels); decide
  when to move from `shadow` to `enforce`.
- Deploy: `deploy.sh` checks the release token only with `ZID_REQUIRE_RELEASE_TOKEN=1`. Left off.
- The privacy sign-off API (ZID-PRI-004) still records a bare gate inside its DPIA package; no source revision is invented for it.
- Customers cannot send receipts for identity cases, Pass or credentials: operators track those by hand. Access is reviewed by people; nothing re-assesses it automatically.
- Independent QA, legal, finance and public-claims approval.
