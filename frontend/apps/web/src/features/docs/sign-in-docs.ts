import type { Section } from "./verify-api-docs";

/** Sign in with Zoiko iD: what a developer's app needs to let people sign in through us (OpenID Connect, authorization code with PKCE).
 * Facts come from the server's own discovery document (session/application/oauth_server.py `metadata`) and the sign-in rules in session/domain/oauth.py. */

const lines = (...l: string[]): string => l.join("\n");

export const SIGN_IN_SECTIONS: Section[] = [
  {
    id: "overview",
    title: "What this is",
    blocks: [
      { kind: "p", text: "Sign in with Zoiko iD lets people sign in to your product with their Zoiko iD account, using standard OpenID Connect. Your product never sees their password or passkey. You receive who they are as a subject id that is private to your app." },
      { kind: "list", items: [
        "Only the authorization code flow with PKCE (S256) is offered. There is no implicit flow and no password grant.",
        "The sign-in page is ours. Your app sends the person there and receives a one-time code on your registered address.",
        "The subject id (sub) is different for every app, so two apps cannot match the same person. The same person always gets the same id in your app.",
        "Zoiko iD keeps personal details out of the ID token. If your app registered the email scope and the person agreed on the consent page, the userinfo answer also carries their email address. A person may decline it, so your app must work without it.",
      ] },
    ],
  },
  {
    id: "register",
    title: "Register your app",
    blocks: [
      { kind: "list", items: [
        "In the console, open Identity Providers, then Applications, then New application. Give it a name, choose Browser or mobile app or Server application, and list the return addresses.",
        "A server application uses a key pair: the console can make it in your browser. You download a connection file and the private key. Zoiko iD never sees or keeps the private key.",
        "Then open Connect your project, pick your tool, and follow the steps. The Node.js and Python kits read the connection file, so no client id or secret goes into an env file.",
        "A sign-in client needs at least one redirect address, written exactly as your app will send it. Optionally add after-sign-out addresses, used when your app signs a person out.",
        "If your app asks for the email address, say in a sentence why. The person sees your words on the consent page.",
        "A sign-in client cannot get a machine token. Calls made by your server use a separate client of their own.",
        "Choose how the client proves itself at the token endpoint: none (a browser or mobile app, protected by PKCE), private_key_jwt (your server signs a short assertion with ES256 or Ed25519), or tls_client_auth (a client certificate).",
      ] },
    ],
  },
  {
    id: "endpoints",
    title: "Addresses",
    blocks: [
      { kind: "p", text: "Do not hard-code these. Read them from the discovery document and let your OpenID Connect library follow it." },
      { kind: "table", head: ["Path on your Zoiko iD address", "Use"], rows: [
        ["/.well-known/openid-configuration", "Discovery: every address and what is supported."],
        ["/oauth2/authorize", "Send the person here to sign in."],
        ["/oauth2/token", "Swap the code for tokens; renew with a refresh token."],
        ["/oauth2/par", "Optional: push the authorization request first (RFC 9126)."],
        ["/oauth2/userinfo", "The subject for an access token with the openid scope, and the email address when the email scope was allowed."],
        ["/oauth2/jwks", "The public keys that sign ID tokens. Cache them and re-read when you meet an unknown kid."],
        ["/connect/endsession", "Send the person here to sign out of Zoiko iD (see Tokens and sign-out)."],
        ["/oauth2/revoke", "Revoke a refresh or access token."],
        ["/oauth2/introspect", "For servers that authenticate with a key or certificate: is this token still good."],
      ] },
    ],
  },
  {
    id: "flow",
    title: "The flow",
    blocks: [
      { kind: "list", items: [
        "1. Make a random code_verifier and its code_challenge: the SHA-256 of the verifier, base64url-encoded. Also make a random state and nonce and keep all three with the person's browser session.",
        "2. Send the person to /oauth2/authorize with response_type=code, client_id, redirect_uri, scope=openid, state, nonce, code_challenge and code_challenge_method=S256. A request without S256 is refused.",
        "3. The person signs in and, for an app that is not ours, agrees to share. They come back to your redirect address with code, state and iss.",
        "4. Check state matches and iss is your Zoiko iD address. Then POST the code and the code_verifier to /oauth2/token.",
        "5. Check the ID token: signature against /oauth2/jwks, iss, aud (your client id), exp and that nonce is the one you made. Use sub as the person's id in your product.",
      ] },
      { kind: "code", caption: "Step 2 and step 4, with curl for the token call", examples: [
        { lang: "curl", code: lines(
          "# step 2: the address the person is sent to (one line, shown wrapped)",
          "https://YOUR-ZOIKO-ID-ADDRESS/oauth2/authorize?response_type=code",
          "  &client_id=YOUR_CLIENT_ID&redirect_uri=https%3A%2F%2Fapp.example.com%2Fcallback",
          "  &scope=openid&state=RANDOM_STATE&nonce=RANDOM_NONCE",
          "  &code_challenge=BASE64URL_SHA256_OF_VERIFIER&code_challenge_method=S256",
          "",
          "# step 4: swap the code for tokens (a public client: no secret)",
          "curl -s -X POST https://YOUR-ZOIKO-ID-ADDRESS/oauth2/token \\",
          "  -d grant_type=authorization_code -d client_id=YOUR_CLIENT_ID \\",
          "  --data-urlencode redirect_uri=https://app.example.com/callback \\",
          "  -d code=THE_CODE -d code_verifier=THE_VERIFIER",
        ) },
      ] },
      { kind: "note", tone: "warn", title: "Check, do not trust", text: "Skipping the state, nonce or ID token checks lets another person's sign-in be attached to the wrong account. A good OpenID Connect library does all of them for you: give it the discovery address and your client id." },
    ],
  },
  {
    id: "tokens",
    title: "Tokens and sign-out",
    blocks: [
      { kind: "list", items: [
        "Refresh tokens rotate: each use gives a new one and retires the old one. Store only the newest, and handle a refusal by asking the person to sign in again.",
        "The ID token's claims are sub, iss, aud, exp, iat, auth_time, acr, nonce and sid. acr says how strongly the person signed in.",
        "Tokens can be bound to your client with DPoP or a client certificate, so a stolen token is useless elsewhere. Use it when your client can.",
        "To sign a person out, forget them in your app, then send the browser to /connect/endsession with id_token_hint (the ID token you received), client_id, and optionally post_logout_redirect_uri (one of your registered after-sign-out addresses, exactly) and state. Zoiko iD ends the sign-in it gave your app. An expired ID token is accepted here. Other apps are not told yet, so they keep their own sessions.",
        "A person can withdraw their agreement at any time. After that your refresh token stops working and they are asked again at the next sign-in.",
      ] },
    ],
  },
];
