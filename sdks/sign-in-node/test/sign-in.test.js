import assert from "node:assert/strict";
import crypto from "node:crypto";
import http from "node:http";
import { test, before, after } from "node:test";

import { ZoikoSignIn, ZoikoSignInError } from "../src/index.js";

const b64u = (b) => Buffer.from(b).toString("base64url");
let server, base, signing, last;

// A small stand-in for Zoiko iD: discovery, key set, token and userinfo. It checks PKCE and the signed client proof the way the real server does.
before(async () => {
  signing = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = { ...signing.publicKey.export({ format: "jwk" }), kid: "token-1", alg: "ES256", use: "sig" };
  const sign = (claims, key = signing.privateKey) => {
    const h = b64u(JSON.stringify({ alg: "ES256", typ: "JWT", kid: "token-1" }));
    const p = b64u(JSON.stringify(claims));
    return `${h}.${p}.${b64u(crypto.sign("sha256", Buffer.from(`${h}.${p}`), { key, dsaEncoding: "ieee-p1363" }))}`;
  };
  server = http.createServer((req, res) => {
    const json = (o, code = 200) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(o)); };
    if (req.url === "/.well-known/openid-configuration") {
      return json({ issuer: base, authorization_endpoint: `${base}/oauth2/authorize`, token_endpoint: `${base}/oauth2/token`, jwks_uri: `${base}/oauth2/jwks`, userinfo_endpoint: `${base}/oauth2/userinfo`, end_session_endpoint: `${base}/connect/endsession` });
    }
    if (req.url === "/oauth2/jwks") return json({ keys: [jwk] });
    if (req.url === "/oauth2/userinfo") return json({ sub: "pair-1", email: "a@example.com" });
    if (req.url === "/oauth2/token") {
      let raw = "";
      req.on("data", (c) => (raw += c));
      req.on("end", () => {
        const f = new URLSearchParams(raw);
        last = f;
        const challenge = b64u(crypto.createHash("sha256").update(f.get("code_verifier") ?? "").digest());
        if (f.get("code") !== "good" || challenge !== globalThis.__challenge) return json({ error: "invalid_grant" }, 400);
        const now = Math.floor(Date.now() / 1000);
        const claims = { iss: base, sub: "pair-1", aud: f.get("client_id"), iat: now, exp: now + 300, nonce: globalThis.__nonce };
        const bad = globalThis.__tamper;
        json({ id_token: bad ? sign(claims, crypto.generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey) : sign(claims), access_token: "at-1", token_type: "Bearer" });
      });
      return;
    }
    json({}, 404);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

const config = (extra = {}) => ({ issuer: base, client_id: "app-1", client_type: "PUBLIC", redirect_uris: ["http://127.0.0.1:4001/callback"], token_endpoint_auth_method: "none", ...extra });

async function begin(zoiko, overrides = {}) {
  const { url, session } = await zoiko.startSignIn(overrides);
  const q = new URL(url).searchParams;
  globalThis.__challenge = q.get("code_challenge");
  globalThis.__nonce = session.nonce;
  globalThis.__tamper = false;
  return { url, q, session };
}

test("builds a sign-in address with PKCE, state and nonce", async () => {
  const { url, q } = await begin(new ZoikoSignIn({ config: config() }), { scope: "openid email" });
  assert.ok(url.startsWith(`${base}/oauth2/authorize?`));
  assert.equal(q.get("code_challenge_method"), "S256");
  assert.equal(q.get("client_id"), "app-1");
  assert.equal(q.get("scope"), "openid email");
  assert.ok(q.get("state") && q.get("nonce"));
});

test("finishes a sign-in: checks the token and reads userinfo", async () => {
  const zoiko = new ZoikoSignIn({ config: config() });
  const { session } = await begin(zoiko);
  const r = await zoiko.finishSignIn(`http://127.0.0.1:4001/callback?code=good&state=${session.state}&iss=${encodeURIComponent(base)}`, session);
  assert.equal(r.claims.sub, "pair-1");
  assert.equal(r.userinfo.email, "a@example.com");
  assert.equal(last.get("client_assertion"), null);
});

test("a server app sends a signed proof the server can read", async () => {
  const pair = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
  const pem = pair.privateKey.export({ type: "pkcs8", format: "pem" });
  const zoiko = new ZoikoSignIn({ config: config({ client_type: "CONFIDENTIAL", token_endpoint_auth_method: "private_key_jwt", key_id: "k1" }), privateKeyPem: pem });
  const { session } = await begin(zoiko);
  await zoiko.finishSignIn(`?code=good&state=${session.state}`, session);
  const [h, p, s] = last.get("client_assertion").split(".");
  const header = JSON.parse(Buffer.from(h, "base64url"));
  const claims = JSON.parse(Buffer.from(p, "base64url"));
  assert.deepEqual([header.alg, header.typ, header.kid], ["ES256", "JWT", "k1"]);
  assert.equal(claims.iss, "app-1");
  assert.equal(claims.aud, `${base}/oauth2/token`);
  assert.ok(claims.jti.length >= 8 && claims.exp - claims.iat <= 300);
  assert.ok(crypto.verify("sha256", Buffer.from(`${h}.${p}`), { key: pair.publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(s, "base64url")));
});

const fails = (promise, code) => assert.rejects(promise, (e) => e instanceof ZoikoSignInError && e.code === code);

test("refuses an answer that is an error, has the wrong state, or the wrong issuer", async () => {
  const zoiko = new ZoikoSignIn({ config: config() });
  const { session } = await begin(zoiko);
  await fails(zoiko.finishSignIn("?error=access_denied", session), "access_denied");
  await fails(zoiko.finishSignIn("?code=good&state=other", session), "state_mismatch");
  await fails(zoiko.finishSignIn(`?code=good&state=${session.state}&iss=https://evil.example`, session), "issuer_mismatch");
});

test("refuses a token signed with a different key", async () => {
  const zoiko = new ZoikoSignIn({ config: config() });
  const { session } = await begin(zoiko);
  globalThis.__tamper = true;
  await fails(zoiko.finishSignIn(`?code=good&state=${session.state}`, session), "bad_id_token");
});

test("refuses a token whose nonce is not ours", async () => {
  const zoiko = new ZoikoSignIn({ config: config() });
  const { session } = await begin(zoiko);
  globalThis.__nonce = "someone-else";
  await fails(zoiko.finishSignIn(`?code=good&state=${session.state}`, session), "bad_id_token");
});

test("refuses a bad connection file or an unregistered return address", async () => {
  assert.throws(() => new ZoikoSignIn({ config: { issuer: base } }), (e) => e.code === "bad_config");
  assert.throws(() => new ZoikoSignIn({ config: config({ token_endpoint_auth_method: "private_key_jwt" }) }), (e) => e.code === "bad_config");
  await fails(new ZoikoSignIn({ config: config() }).startSignIn({ redirectUri: "https://evil.example/cb" }), "bad_config");
});

test("builds a sign-out address from the ID token, and only adds a return address when asked", async () => {
  const zoiko = new ZoikoSignIn({ config: config() });
  const plain = new URL(await zoiko.signOutUrl({ idToken: "a.b.c" }));
  assert.equal(plain.origin + plain.pathname, `${base}/connect/endsession`);
  assert.equal(plain.searchParams.get("id_token_hint"), "a.b.c");
  assert.equal(plain.searchParams.get("client_id"), "app-1");
  assert.equal(plain.searchParams.has("post_logout_redirect_uri"), false);
  const back = new URL(await zoiko.signOutUrl({ idToken: "a.b.c", returnTo: "http://127.0.0.1:4001/bye", state: "s1" }));
  assert.equal(back.searchParams.get("post_logout_redirect_uri"), "http://127.0.0.1:4001/bye");
  assert.equal(back.searchParams.get("state"), "s1");
  await fails(zoiko.signOutUrl({}), "bad_request");
});

test("fromFiles finds the private key next to the connection file, by the name the file gives", async () => {
  const fs = await import("node:fs/promises");
  const os = await import("node:os");
  const path = await import("node:path");
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "zoiko-"));
  const { privateKey } = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
  await fs.writeFile(path.join(dir, "private-key.pem"), privateKey.export({ type: "pkcs8", format: "pem" }));
  await fs.writeFile(path.join(dir, "zoiko-id-connection.json"), JSON.stringify(config({ token_endpoint_auth_method: "private_key_jwt", key_id: "k1", private_key_file: "private-key.pem" })));
  const zoiko = await ZoikoSignIn.fromFiles({ configFile: path.join(dir, "zoiko-id-connection.json") });
  assert.ok(zoiko.privateKeyPem.includes("PRIVATE KEY"));
  await fs.rm(dir, { recursive: true });
});
