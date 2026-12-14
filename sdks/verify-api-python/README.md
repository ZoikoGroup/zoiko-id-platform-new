# zoiko-verify (Python)

Verify your own customers with Zoiko iD **from your own server**. One small package: sign in (a secret, or better a private key), start a verification, read the minimized result, and check the signed webhook. Standard library plus `cryptography`.

> Run this on a server you control. Never put the secret or the private key in a web page or a mobile app. The customer only ever gets the one-time `launch_url`.

## Sign in

```python
from zoiko_verify import VerifyClient

# A private key is the stronger choice: Zoiko iD holds only your public key, so there is nothing to leak.
client = VerifyClient(
    "https://YOUR-API-ADDRESS",
    client_id="zpc_...",
    private_key_pem=open("verify-key.pem", "rb").read(),  # EC P-256 or Ed25519
    key_id="my-key-2026",
)

# Or a secret:
# client = VerifyClient("https://YOUR-API-ADDRESS", client_id="zpc_...", client_secret=os.environ["ZOIKO_CLIENT_SECRET"])
```

The client gets a token, reuses it until a minute before it ends, and on a `401` renews it once and retries that call once. A private-key client signs a fresh single-use assertion for each token request.

## Start and read a verification

```python
session = client.create_session(
    idempotency_key="order-1001-verify",  # yours: repeat the same key after a timeout and you get the same session back
    customer_reference="customer-1001",  # your own id for the customer, not an identity
    country="US",
    purpose_code="customer_onboarding",
)
send_to_customer(session["launch_url"])  # shown once

decision = client.get_decision(session["session_id"])
# decision["outcome"] is verified / not_verified / inconclusive / review_required
```

A created session is **not** an approval. Decide what to do for your customer only from a decision, and only after reading its `assurance` and `checks`: Zoiko iD attests the evidence, and the decision to open an account stays yours.

## Risk summary and refused photographs

**Risk summary.** If your company turned on "Share risk summary" for this application (Developers, application settings), the decision also carries a `risk` block: `level` (`LOW`, `MEDIUM`, `HIGH` or `NOT_ENOUGH_SIGNALS`), the `reasons` behind it and the `rules_version` that produced it. It is advice for your own reviewers: it is never a score and never changes the outcome. It is absent when the setting is off, so read it only if present and always act on `outcome`, `assurance` and `checks` first.

**Refused photographs.** When a photograph is refused the API answers `CAPTURE_REFUSED` with the reason. A refused photograph does not use up an attempt and the person can take another. After too many refused photographs the session ends and the same error says to ask for a new link: create a new session for them.

## Your own screens instead of the Zoiko page

Use this only if you want the person to stay on your page. It needs the `verifications:capture` scope (Developers, Application scopes) on a **production** application. Do not send the `launch_url`; make these four calls from your server, in order:

1. **Requirements**: get the notice and its version. Show the person the whole notice.
2. **Consent**: send their answer. A "no" ends the verification with nothing photographed.
3. **Nonce**: get the one-time value just before taking the photographs. When `liveness` is on it also gives the head turns (`challenge`): record a few small frames while the person follows them.
4. **Capture**: send the document photograph and the face photograph. If the answer says `retry`, ask for a new nonce and take them again.

```python
needs = client.capture_requirements(session_id)
show_to_person(needs["notice"])  # all of it, before they answer
client.capture_consent(session_id, consented=True, notice_version=needs["notice_version"], notice_shown=True)

step = client.capture_nonce(session_id)
document, selfie, frames = take_photographs(step.get("challenge"))  # your page; JPEG or PNG bytes
result = client.capture(session_id, nonce=step["nonce"], document=document, selfie=selfie, liveness_frames=frames)

if not result["done"]:
    show_retry(result["reason"], result["attempts_left"])
else:
    decision = client.get_decision(session_id)  # or wait for the webhook
```

`liveness_frames` is a list of `(milliseconds_from_start, bytes)`; leave it out when `needs["liveness"]` is false. Send `name` only when `needs["name"]` is `person`. Do not keep the photographs longer than you have to.

## Check a webhook

```python
from zoiko_verify import WebhookError, verify_webhook

keys = fetch_signing_keys()  # GET /v1/webhooks/signing-keys, cached; refresh when a delivery names an unknown key id

try:
    event_id = verify_webhook(url=REGISTERED_URL, body=raw_request_body, headers=request.headers, keys=keys)
except WebhookError as e:
    return 401  # e.code says why: missing, stale, digest mismatch, unknown key, invalid signature
```

Pass the **exact raw body**, not re-serialised JSON. Deliveries are at least once and can arrive twice or out of order: deduplicate on the event id and reconcile with `decision_version`.

## Errors

Every error answer raises `VerifyError` with the API's own `code` (for example `INVALID_IDEMPOTENCY_REUSE`, `RATE_LIMITED`, `IP_NOT_ALLOWED`), the HTTP `status`, and `retryable`.

## Sandbox

```python
client.sandbox_session("approved", idempotency_key="sb-1")  # a session already at a simulated result
client.simulate(session_id, "declined")  # move an open sandbox session
```

Sandbox results are synthetic and never a real check.
