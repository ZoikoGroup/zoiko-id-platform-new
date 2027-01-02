# @zoiko/sign-in

Sign in with Zoiko iD, for your server. OpenID Connect, authorization code with PKCE. Node 20 or newer, no dependencies.

Status: first version (0.1.0), not published. Checked against a stand-in server in `test/`; the signed-key (server app)
path has not yet been run against a real Zoiko iD server.

## What you need

1. In the console, open **Identity Providers → Applications → New application**.
2. Choose the kind of app and give its return address. For a server app, click **Make a key pair for me**.
3. Download the **connection file** (no secret in it) and, for a server app, the **private key** (Zoiko iD does not keep it).

## Use it

```js
import { ZoikoSignIn } from "@zoiko/sign-in";

const zoiko = await ZoikoSignIn.fromFiles({ configFile: "zoiko-id-connection.json", privateKeyFile: "private-key.pem" });

// 1. Send the person to sign in. Keep `session` on your server until they come back.
const { url, session } = await zoiko.startSignIn({ scope: "openid email" });

// 2. When they come back to your return address:
const { claims, userinfo } = await zoiko.finishSignIn(callbackUrl, session);
```

A browser or mobile app has no private key: leave out `privateKeyFile`.

## What it checks for you

State and issuer on the way back; the code swap with PKCE; the ID token's signature, issuer, audience, expiry and nonce;
that userinfo is about the same person. It signs the client proof for a server app (`private_key_jwt`, ES256).

## What it does not do

## Sign out

Forget the person in your own app, then send the browser to the address from:

```
await zoiko.signOutUrl({ idToken: tokens.id_token, returnTo, state })
```

Zoiko iD ends the person's sign-in it gave this app and sends the browser to `returnTo` (only an "after sign-out" address registered for your app; otherwise it shows its own "You are signed out" page). It does not tell your other apps; they keep their own sessions until they sign out too.

No refresh tokens, no token storage. Your app keeps its own session.

Errors are `ZoikoSignInError` with a stable `code` (for example `access_denied`, `state_mismatch`, `bad_id_token`).
Show your own message; never show `message` or text from the address to a person.

A runnable example is in `examples/quickstart/app.js`. Tests: `npm test`.
