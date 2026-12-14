# Zoiko iD Verify API for Node

A small client for your **server** (Node 20 or newer, no dependencies) and the check for a signed webhook delivery. It is the Node counterpart of `sdks/verify-api-python`.

```js
import { VerifyClient, verifyWebhook } from "@zoiko/verify";

const client = new VerifyClient("https://api.example.com", { clientId, clientSecret });
const session = await client.createSession({
  idempotencyKey: "order-1234-verify", // required; reuse it when you retry
  customerReference: "customer-77",    // your own id, not an identity
  country: "GB",
  purposeCode: "customer_onboarding",
  // expectedName: "Anna Mueller",     // live checks: the document must carry this name, so nobody types one
});
// send the customer to session.launch_url (it is shown once)
```

Rules it keeps: the secret never leaves your server (never put it in a web page or a mobile app); the token is cached and renewed; a 401 renews it once and retries once; every create needs an idempotency key; an error keeps the API's own `code`.

## Risk summary and refused photographs

**Risk summary.** If your company turned on "Share risk summary" for this application (Developers, application settings), the decision also carries a `risk` block: `level` (`LOW`, `MEDIUM`, `HIGH` or `NOT_ENOUGH_SIGNALS`), the `reasons` behind it and the `rules_version` that produced it. It is advice for your own reviewers: it is never a score and never changes the outcome. It is absent when the setting is off, so read it only if present and always act on `outcome`, `assurance` and `checks` first.

**Refused photographs.** When a photograph is refused the API answers `CAPTURE_REFUSED` with the reason. A refused photograph does not use up an attempt and the person can take another. After too many refused photographs the session ends and the same error says to ask for a new link: create a new session for them.

## Your own screens instead of the Zoiko page

Use this only if you want the person to stay on your page. It needs the `verifications:capture` scope (Developers, Application scopes) on a **production** application. Do not send the `launch_url`; make these four calls from your server, in order:

1. **Requirements**: get the notice and its version. Show the person the whole notice.
2. **Consent**: send their answer. A "no" ends the verification with nothing photographed.
3. **Nonce**: get the one-time value just before taking the photographs. When `liveness` is on it also gives the head turns (`challenge`): record a few small frames while the person follows them.
4. **Capture**: send the document photograph and the face photograph. If the answer says `retry`, ask for a new nonce and take them again.

```js
const needs = await client.captureRequirements(sessionId);
showToPerson(needs.notice); // all of it, before they answer
await client.captureConsent(sessionId, { consented: true, noticeVersion: needs.notice_version, noticeShown: true });

const step = await client.captureNonce(sessionId);
const { document, selfie, frames } = await takePhotographs(step.challenge); // your page; JPEG or PNG Buffers
const result = await client.capture(sessionId, { nonce: step.nonce, document, selfie, livenessFrames: frames });

if (!result.done) showRetry(result.reason, result.attempts_left);
else await client.getDecision(sessionId); // or wait for the webhook
```

`livenessFrames` is a list of `{ tMs, image }`; leave it out when `needs.liveness` is false. Send `name` only when `needs.name` is `person`. Do not keep the photographs longer than you have to.

## Webhooks

```js
const eventId = verifyWebhook({ url: REGISTERED_URL, body: rawBodyBuffer, headers: req.headers, keys: signingKeys });
```

Pass the EXACT raw bytes and the address exactly as registered. It checks the RFC 9421 signature over all six components, the RFC 9530 content digest and the age, and throws `WebhookError` otherwise. There is no unsigned path. Deliveries can arrive twice or out of order: deduplicate on the event id and keep the highest `decision_version`. Fetch the signing keys from `GET /v1/webhooks/signing-keys`, and fetch them again when a delivery names an unknown key id.

## Quickstart

`examples/quickstart/` is a complete server (start a session, receive the signed result, show the decision). Copy `.env.example` to `.env`, fill it in, and run `npm run quickstart`.

## Tests

`npm test` (Node's own test runner).

## What it does not do

No private-key client assertion yet (the Python package has it), no automatic retries, and no recheck, cancel or sandbox calls. Act on a customer only from a decision, after reading its `assurance` and `checks`.
