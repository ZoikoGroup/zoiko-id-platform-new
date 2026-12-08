# CR-182: Verify API: a progress webhook, so a company sees how far each person has got

Status: built 3 Dec 2026 (uncommitted). Source: `ZID-EXT-IDV-001`, epic E08 (partner webhooks); compared against the optional "event" webhook of other identity-check services.

**Why.** A company only heard about a verification when it ended (CR-152: `session_decided`, `session_closed`). It could not see that a person had opened the link, started the capture or been asked to retake, so it could not show progress or follow up on someone who stalled.

**One new event**, subscribable from the existing webhook endpoints: `com.zoiko.id.verification.api.session_progress.v1`. It is sent when a session becomes `opened`, `capture_started`, `submitted` or `action_required` (a retake is needed). Payload: session id, application id, the company's own customer reference, sandbox flag, status.

**What it is not.** It carries no decision, outcome, reason, score, photograph or document detail. The decision webhook stays the only place a result appears.

**How.** Written to the outbox in the same transaction as the status change, so a request that is rolled back (a service problem that spends no try) sends nothing. It has its own aggregate (`verify_api_session_progress`) and its own contiguous versions, so the decision stream's versions are untouched. Registered in `SUBSCRIBABLE`, `contracts/asyncapi/proposed-events.yaml` and the regenerated AsyncAPI contract.

**Tests.** `test_verify_api_live_pg.py` (retake then inconclusive): progress events exist, start with `opened`, have contiguous versions and carry no outcome or reason.

**Not in this change.** A resubmission hold (a short wait before telling the company a retake is needed), a console view of progress, SDK callbacks for these events.
