// Sign in with Zoiko iD, for a partner's server. OpenID Connect: authorization code with PKCE.
// No dependencies. Reads the connection file you download from the console; no secret is typed into an env file.
import crypto from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";

const b64u = (buf) => Buffer.from(buf).toString("base64url");
const trimSlash = (s) => s.replace(/\/$/, "");

/** Raised for anything that stops a sign-in. `code` is stable; show your own wording, not `message`. */
export class ZoikoSignInError extends Error {
  constructor(code, message) {
    super(message ?? code);
    this.name = "ZoikoSignInError";
    this.code = code;
  }
}

export class ZoikoSignIn {
  /** `config` is the downloaded connection file (parsed). `privateKeyPem` is needed for a server app (token_endpoint_auth_method private_key_jwt). */
  constructor({ config, privateKeyPem, fetch: fetchFn = globalThis.fetch }) {
    for (const k of ["issuer", "client_id"]) if (!config?.[k]) throw new ZoikoSignInError("bad_config", `connection file has no ${k}`);
    if (config.token_endpoint_auth_method === "private_key_jwt" && !privateKeyPem) {
      throw new ZoikoSignInError("bad_config", "this app signs with a private key: pass privateKeyPem or privateKeyFile");
    }
    this.config = config;
    this.privateKeyPem = privateKeyPem;
    this.fetch = fetchFn;
    this.meta = null;
  }

  /** Build from the two files the console gives you. Put them in one folder: the connection file names its key file
   * (`private_key_file`), which is looked for next to it unless `privateKeyFile` says otherwise. */
  static async fromFiles({ configFile, privateKeyFile, fetch }) {
    const config = JSON.parse(await readFile(configFile, "utf8"));
    if (!privateKeyFile && config.private_key_file) privateKeyFile = path.resolve(path.dirname(configFile), config.private_key_file);
    const privateKeyPem = privateKeyFile ? await readFile(privateKeyFile, "utf8") : undefined;
    return new ZoikoSignIn({ config, privateKeyPem, fetch });
  }

  async discovery() {
    if (this.meta) return this.meta;
    const url = `${trimSlash(this.config.issuer)}/.well-known/openid-configuration`;
    const res = await this.fetch(url);
    if (!res.ok) throw new ZoikoSignInError("discovery_failed", `discovery answered ${res.status}`);
    const meta = await res.json();
    if (trimSlash(meta.issuer) !== trimSlash(this.config.issuer)) throw new ZoikoSignInError("issuer_mismatch", "discovery names a different issuer");
    return (this.meta = meta);
  }

  /** Step 1. Returns the address to send the person to, and `session`: keep it on your server (for example in the person's session) until they come back. */
  async startSignIn({ scope = "openid", redirectUri } = {}) {
    const meta = await this.discovery();
    const redirect = redirectUri ?? this.config.redirect_uris?.[0];
    if (!redirect) throw new ZoikoSignInError("bad_config", "no return address");
    if (this.config.redirect_uris?.length && !this.config.redirect_uris.includes(redirect)) throw new ZoikoSignInError("bad_config", "return address is not registered");
    const verifier = b64u(crypto.randomBytes(32));
    const session = { state: b64u(crypto.randomBytes(16)), nonce: b64u(crypto.randomBytes(16)), verifier, redirectUri: redirect };
    const url = new URL(meta.authorization_endpoint);
    url.search = new URLSearchParams({
      response_type: "code",
      client_id: this.config.client_id,
      redirect_uri: redirect,
      scope,
      state: session.state,
      nonce: session.nonce,
      code_challenge: b64u(crypto.createHash("sha256").update(verifier).digest()),
      code_challenge_method: "S256",
    }).toString();
    return { url: url.toString(), session };
  }

  /** Step 2. `callback` is the full address (or the query string) the person came back to. Returns { claims, userinfo, tokens }. */
  async finishSignIn(callback, session) {
    const meta = await this.discovery();
    const q = callback instanceof URLSearchParams ? callback : new URL(String(callback), "http://x.invalid").searchParams;
    if (q.get("error")) throw new ZoikoSignInError(q.get("error"), "Zoiko iD did not finish the sign-in");
    if (!session || q.get("state") !== session.state) throw new ZoikoSignInError("state_mismatch", "unknown or reused sign-in");
    if (q.get("iss") && trimSlash(q.get("iss")) !== trimSlash(meta.issuer)) throw new ZoikoSignInError("issuer_mismatch", "answer came from a different issuer");
    const code = q.get("code");
    if (!code) throw new ZoikoSignInError("no_code", "no code in the answer");

    const body = new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: session.redirectUri,
      client_id: this.config.client_id,
      code_verifier: session.verifier,
    });
    if (this.privateKeyPem) {
      body.set("client_assertion_type", "urn:ietf:params:oauth:client-assertion-type:jwt-bearer");
      body.set("client_assertion", this.#assertion(meta));
    }
    const res = await this.fetch(meta.token_endpoint, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body });
    const tokens = await res.json().catch(() => ({}));
    if (!res.ok) throw new ZoikoSignInError(tokens.error ?? "token_failed", `token request answered ${res.status}`);

    const claims = await this.#checkIdToken(meta, tokens.id_token, session.nonce);
    let userinfo = null;
    if (tokens.access_token && meta.userinfo_endpoint) {
      const u = await this.fetch(meta.userinfo_endpoint, { headers: { authorization: `Bearer ${tokens.access_token}` } });
      if (u.ok) {
        userinfo = await u.json();
        if (userinfo.sub !== claims.sub) throw new ZoikoSignInError("subject_mismatch", "userinfo is for a different person");
      }
    }
    return { claims, userinfo, tokens };
  }

  /** Sign out. Returns the address to send the browser to, which ends the person's Zoiko iD sign-in.
   * Pass the `id_token` you got from finishSignIn (tokens.id_token). `returnTo` must be one of the
   * "after sign-out" addresses registered for the app; without it the person sees Zoiko iD's own page. */
  async signOutUrl({ idToken, returnTo, state } = {}) {
    const meta = await this.discovery();
    if (!meta.end_session_endpoint) throw new ZoikoSignInError("not_supported", "this Zoiko iD has no sign-out address");
    if (!idToken) throw new ZoikoSignInError("bad_request", "idToken is needed to say whose sign-in to end");
    const url = new URL(meta.end_session_endpoint);
    const q = { id_token_hint: idToken, client_id: this.config.client_id };
    if (returnTo) q.post_logout_redirect_uri = returnTo;
    if (returnTo && state) q.state = state;
    url.search = new URLSearchParams(q).toString();
    return url.toString();
  }

  #assertion(meta) {
    const now = Math.floor(Date.now() / 1000);
    const header = { alg: "ES256", typ: "JWT", ...(this.config.key_id ? { kid: this.config.key_id } : {}) };
    const claims = { iss: this.config.client_id, sub: this.config.client_id, aud: meta.token_endpoint, iat: now, exp: now + 60, jti: b64u(crypto.randomBytes(16)) };
    const input = `${b64u(JSON.stringify(header))}.${b64u(JSON.stringify(claims))}`;
    return `${input}.${b64u(crypto.sign("sha256", Buffer.from(input), { key: this.privateKeyPem, dsaEncoding: "ieee-p1363" }))}`;
  }

  async #checkIdToken(meta, idToken, nonce) {
    const parts = String(idToken ?? "").split(".");
    if (parts.length !== 3) throw new ZoikoSignInError("bad_id_token", "no ID token");
    const header = JSON.parse(Buffer.from(parts[0], "base64url"));
    const claims = JSON.parse(Buffer.from(parts[1], "base64url"));
    if (header.alg !== "ES256" && header.alg !== "EdDSA") throw new ZoikoSignInError("bad_id_token", "unexpected signing algorithm");
    const jwks = await (await this.fetch(meta.jwks_uri)).json();
    const jwk = jwks.keys.find((k) => k.kid === header.kid);
    if (!jwk) throw new ZoikoSignInError("bad_id_token", "signing key not found");
    const key = crypto.createPublicKey({ key: jwk, format: "jwk" });
    const signed = Buffer.from(`${parts[0]}.${parts[1]}`);
    const sig = Buffer.from(parts[2], "base64url");
    const ok = header.alg === "ES256" ? crypto.verify("sha256", signed, { key, dsaEncoding: "ieee-p1363" }, sig) : crypto.verify(null, signed, key, sig);
    if (!ok) throw new ZoikoSignInError("bad_id_token", "signature does not match");
    if (trimSlash(claims.iss) !== trimSlash(meta.issuer)) throw new ZoikoSignInError("bad_id_token", "wrong issuer");
    if (![].concat(claims.aud).includes(this.config.client_id)) throw new ZoikoSignInError("bad_id_token", "token is for another app");
    if (!(claims.exp * 1000 > Date.now() - 30000)) throw new ZoikoSignInError("bad_id_token", "token expired");
    if (claims.nonce !== nonce) throw new ZoikoSignInError("bad_id_token", "nonce does not match");
    return claims;
  }
}
