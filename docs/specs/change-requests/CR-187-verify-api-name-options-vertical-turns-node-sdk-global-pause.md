# CR-187: Verify API: the name options, up and down head turns, a Node SDK, and a pause for the global identity policy

Status: built 4 Dec 2026 (uncommitted). Follows CR-182 to CR-186.

## 1. The name the document is held to

- **Company-supplied name.** A production session may carry `expected_name` (2 to 100 characters). The document must carry that name; the person is not asked to type one, and whatever the person might type is ignored, so a borrowed document does not pass because the borrower typed the document holder's name. It is stored in `verify.api_session.expected_name` (migration `verify_api_0024`), never returned by any answer, cleared when the link ends (decision, cancel, expiry) and by an erasure case. The sandbox refuses it (the sandbox takes made-up people only and has no document step). It is part of the idempotency hash.
- **Optional name check.** `api_application.name_check_required` (default true, today's behaviour), set with `PUT /v1/verify-api/applications/{id}/settings`. When false and the session has no `expected_name`, the page does not ask for a name and the decision lists `face_match` alone, because no name check ran (`checks_for(name_checked=False)`). A company that sends a name always gets the check.
- The hosted page is told who supplies the name (`name`: `person`, `company` or `none`) and skips the "Your details" step unless it is `person`. The company's settings card has the toggle.

## 2. Up and down head turns (default off)

`ZID_VERIFY_LIVENESS_VERTICAL=on` lets the challenge also ask for up and down. The vertical reading is where the nose tip sits between the eye line and the mouth line, relative to the person's own first frames (`liveness_challenge.pitch`). The sideways-only challenge, its order for a given capture value and its judging are unchanged when the setting is off. The vertical thresholds (`TURN_AT_V`, `CENTRE_WITHIN_V`) are engineering values, not measured on real captures, and the vertical signal is weaker than the sideways one; measure before relying on it. The page shows "tilt your head up / down" with arrows.

## 3. A Node SDK and quickstart

`sdks/verify-api-node`: Node 20 or newer, no dependencies. `VerifyClient` (token cached and renewed, one retry on 401, required idempotency key, the API's own error code), `verifyWebhook` (RFC 9421 signature over all six components, RFC 9530 digest, age limit, ES256 and EdDSA), a complete quickstart server, and 7 tests with the built-in runner. Not in it: the private-key client assertion, retries, recheck, cancel or sandbox calls. The Python SDK's `create_session` gained `expected_name`.

## 4. Pausing the global identity policy

An operator applies a hold (the existing Holds screen, CR-078) on provider `zoiko-id`, service `GLOBAL_IDV_POLICY`; the screen has a button that fills these in. While it is in force, no new identity check starts in a country served by the global policy (`GLOBAL_POLICY_SUSPENDED` on the account route, `MARKET_NOT_ENABLED` on the hosted live check, and the page reports the check unavailable). A country with a policy of its own is not touched. It is enforced at once and lifted by a different person, as every hold is.

## 5. Logos on the verification page (the frontend for CR-166)

The backend already took, scanned, re-encoded and approved logos. Nothing in the web console, the operator console or the person's page used it. Now:
- the company's application page has a Logo card (choose a JPEG or PNG up to 2 MB, see its status, remove it); a sandbox page shows an uploaded logo while it waits;
- the operator console has a Logos tab under Identity verification that shows the picture itself and approves or rejects it, bound to the picture's digest (a rejection needs a reason the company can read);
- the person's page shows the approved logo above the page (`/api/verify-hosted/{link}/logo`, which passes only a JPEG and answers 404 for anything else, so the page shows the name as text).

Custom domains stay out of version 1, as the product position says.

## Not in this change

Server-saved wizard progress, PDF identity documents, "continue on my phone", address and other documents, measured thresholds for any liveness turn, the private-key assertion in the Node SDK.
