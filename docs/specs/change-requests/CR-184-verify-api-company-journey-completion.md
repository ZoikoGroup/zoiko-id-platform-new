# CR-184: Verify API: funnel for company sessions, the name check shown in the decision, and a quickstart project

Status: built 3 Dec 2026 (uncommitted). Follows CR-182 (progress webhook) and CR-183 (typed name check).

**1. Funnel for company sessions.** The analytics module said a Verify API session "has no funnel" because only its decision or close was announced. `verification.api.session_progress` now also announces `created` (with `expires_at`), so the existing funnel (created, started, submitted, decided, with drop-off reasons) counts company sessions. `opened` feeds the notice-presented step, `capture_started` the start, `submitted` the submission. Sessions that only announce a decision still have no funnel, as before. Files: `verify_analytics` ingest allow-list and journey builder; `sessions_service.announce_progress` (created is sent when a session is made).

**2. The name check is visible.** A live decision now lists `{"method": "document_name", "result": "pass"}` before `face_match`. Every capture that reaches a decision has passed it (a capture whose name is not on the document is refused before any decision), so it is always a pass; it is listed so a company can see the name was checked. Still no document-authenticity or liveness check is ever listed.

**3. Quickstart project.** `sdks/verify-api-python/examples/quickstart/` (`.env.example`, `app.py`, `README.md`): starts a session, sends the customer to the launch link, receives and verifies the signed webhook (public signing keys fetched and cached, refreshed on an unknown key id), deduplicates by event id, keeps the highest decision version, and shows the decision. There is no shared webhook secret: deliveries are signed with Zoiko iD's public keys. Test: `tests/test_quickstart.py` (signed delivery believed, repeat ignored, older version never replaces a newer, altered or unsigned refused).

**Also.** The public developer guide lists the progress event.

**Not in this change.** A test mode that runs the real image pipeline without go-live approval (needs a decision on whether a test may run the real engine), a shared-secret webhook option (not recommended: the public-key signing is stronger), and a Node quickstart.
