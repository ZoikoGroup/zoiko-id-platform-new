# zoiko-sign-in (Python)

Sign in with Zoiko iD, for your Python server. OpenID Connect, authorization code with PKCE. Python 3.11 or newer; one
dependency (`cryptography`, for the signatures).

Status: first version (0.1.0), not published. Checked against a stand-in server in `tests/`; the signed-key (server app)
path has not yet been run against a real Zoiko iD server.

## What you need

1. In the console, open **Identity Providers → Applications → New application**.
2. Choose a server application and click **Make a key pair for me**.
3. Download the **connection file** (no secret in it) and the **private key** (Zoiko iD does not keep it).

## Use it

```python
from zoiko_sign_in import ZoikoSignIn

zoiko = ZoikoSignIn.from_files("zoiko-id-connection.json", "private-key.pem")

# 1. Send the person to sign in. Keep `session` on your server until they come back.
url, session = zoiko.start_sign_in(scope="openid email")

# 2. When they come back to your return address:
result = zoiko.finish_sign_in(callback_url, session)   # {"claims": ..., "userinfo": ..., "tokens": ...}
```

## What it checks for you

State and issuer on the way back; the code swap with PKCE; the ID token's signature, issuer, audience, expiry and nonce;
that userinfo is about the same person. It signs the client proof (`private_key_jwt`, ES256).

## What it does not do

## Sign out

Forget the person in your own app, then send the browser to the address from:

```
zoiko.sign_out_url(tokens["id_token"], return_to, state)
```

Zoiko iD ends the person's sign-in it gave this app and sends the browser to `returnTo` (only an "after sign-out" address registered for your app; otherwise it shows its own "You are signed out" page). It does not tell your other apps; they keep their own sessions until they sign out too.

No refresh tokens, no token storage. Your app keeps its own session.

Errors are `ZoikoSignInError` with a stable `.code` (for example `access_denied`, `state_mismatch`, `bad_id_token`).
Show your own message; never show the error text or anything from the address to a person.

Tests: `pytest`.
