# Quickstart: verify your own customers

A small server that starts a verification, receives the signed result and shows it. It uses only the standard library and the `zoiko_verify` package.

## 1. Get your credentials

In the Zoiko iD console: **Developers, Applications**: create an application and a credential. You get a **client id** (`zpc_...`) and either a secret or a private key. Register this server's webhook address under **Developers, Webhooks**.

There is **no webhook secret** to keep. Zoiko iD signs every delivery (RFC 9421) and you check it with its **public** signing keys (`GET /v1/webhooks/signing-keys`, no sign-in needed). The example fetches and caches them, and fetches again when a delivery names a key it does not have.

## 2. Configure

```
cp .env.example .env     # then fill it in; never commit .env
pip install -e ../..     # the zoiko_verify package, from the repository root (sdks/verify-api-python)
python app.py
```

Run it on a server you control and make `ZOIKO_WEBHOOK_URL` reachable from the internet (a tunnel works for a test). Never put the client secret or private key in a web page or a mobile app.

## 3. Try it

1. Open `http://localhost:8080/` and press **Verify me**. You are sent to the Zoiko iD page (the launch link is shown only once, in the answer to create).
2. Complete the steps as your customer would: type your name as it is on the document, photograph the document, take a live photo of your face. Use **Developers, Test Lab** first if you only want to see the flow with a simulated result.
3. Your server receives `session_progress` events as the customer moves forward, then `session_decided` (or `session_closed` if they cancel or run out of time). Open `/result?session=<session id>` to see the decision.

## What to do with a result

- A created session is **not** an approval. Decide only from a **decision**, and read its `assurance` and `checks` first.
- `outcome` is `verified`, `not_verified`, `inconclusive` or `review_required`. A face that did not match after the allowed tries is `inconclusive`, never an accusation.
- Deliveries are **at least once** and can arrive twice or out of order. Deduplicate on the event id and keep the highest `decision_version` per session.
- The decision holds no photograph and no document detail. Photographs, if the deployment keeps any, are kept encrypted for a short period and opened only from the console under a recorded reason.

`tests/test_quickstart.py` runs this receiver against deliveries signed the way the platform signs them.
