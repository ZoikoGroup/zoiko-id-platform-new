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
