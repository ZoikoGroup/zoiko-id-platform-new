import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { test } from "node:test";

import { contentDigest, SIGNED_COMPONENTS, VerifyClient, VerifyError, verifyWebhook, WebhookError } from "../src/index.js";

const URL_ = "https://shop.example.com/webhooks/zoiko";
const NOW = 1_800_000_000;

/** A delivery signed the way the platform signs one (RFC 9421 over the six components, RFC 9530 digest). */
function deliver({ alg = "ES256", body = '{"type":"x"}', created = NOW, eventId = "evt_1", components = SIGNED_COMPONENTS, url = URL_ } = {}) {
  const { publicKey, privateKey } = alg === "ES256" ? generateKeyPairSync("ec", { namedCurve: "P-256" }) : generateKeyPairSync("ed25519");
  const jwk = { ...publicKey.export({ format: "jwk" }), kid: "k1" };
  const raw = Buffer.from(body);
  const headers = { "content-type": "application/json", "content-digest": contentDigest(raw), "x-zoiko-event-id": eventId };
  const values = { "@method": "POST", "@authority": new globalThis.URL(url).host, "@target-uri": url, ...headers };
  const params = `(${components.map((c) => `"${c}"`).join(" ")})`;
  const base = components.map((c) => `"${c}": ${values[c]}`).join("\n") + `\n"@signature-params": ${params};created=${created};keyid="k1"`;
  const sig = alg === "ES256" ? sign("sha256", Buffer.from(base), { key: privateKey, dsaEncoding: "ieee-p1363" }) : sign(null, Buffer.from(base), privateKey);
  headers["signature-input"] = `zid=${params};created=${created};keyid="k1"`;
  headers.signature = `zid=:${sig.toString("base64")}:`;
  return { raw, headers, keys: [jwk] };
}

const check = (d, over = {}) => verifyWebhook({ url: URL_, body: d.raw, headers: d.headers, keys: d.keys, now: NOW, ...over });
const refused = (fn, code) => assert.throws(fn, (e) => e instanceof WebhookError && e.code === code);

test("a genuine delivery is believed, for both key types the API signs with, and gives its event id", () => {
  for (const alg of ["ES256", "EdDSA"]) assert.equal(check(deliver({ alg })), "evt_1");
});

test("an altered body, a stale or missing signature, an unknown key and a narrower signature are all refused", () => {
  const d = deliver();
  refused(() => verifyWebhook({ url: URL_, body: Buffer.from('{"type":"y"}'), headers: d.headers, keys: d.keys, now: NOW }), "WEBHOOK_DIGEST_MISMATCH");
  refused(() => check(d, { now: NOW + 301 }), "WEBHOOK_SIGNATURE_STALE");
  refused(() => check({ ...d, headers: { ...d.headers, signature: undefined } }), "WEBHOOK_SIGNATURE_MISSING");
  refused(() => check({ ...d, keys: [{ ...d.keys[0], kid: "other" }] }), "WEBHOOK_KEY_UNKNOWN");
  const narrow = deliver({ components: SIGNED_COMPONENTS.slice(0, 4) });
  refused(() => check(narrow), "WEBHOOK_SIGNATURE_MALFORMED");
});

test("a signature made for another address, or by another key, is refused", () => {
  const d = deliver();
  refused(() => check(d, { url: "https://evil.example.com/webhooks/zoiko" }), "WEBHOOK_SIGNATURE_INVALID");
  const other = deliver();
  refused(() => check({ ...d, keys: other.keys }), "WEBHOOK_SIGNATURE_INVALID");
  const wrongEvent = { ...d, headers: { ...d.headers, "x-zoiko-event-id": "evt_2" } };
  refused(() => check(wrongEvent), "WEBHOOK_SIGNATURE_INVALID");
});

test("the digest matches the RFC 9530 form", () => {
  assert.equal(contentDigest(Buffer.from("hello")), `sha-256=:${createHash("sha256").update("hello").digest("base64")}:`);
});

function fakeFetch(handler) {
  const calls = [];
  const f = async (url, init = {}) => {
    calls.push({ url, init });
    const { status = 200, json = {} } = handler(url, init, calls.length);
    return new Response(JSON.stringify(json), { status, headers: { "content-type": "application/json" } });
  };
  return { f, calls };
}

test("the client takes a token once, sends it, and sends the idempotency key and the expected name", async () => {
  const { f, calls } = fakeFetch((url) => (url.endsWith("/oauth2/token") ? { json: { access_token: "tok", expires_in: 900 } } : { status: 201, json: { session_id: "vfs_1" } }));
  const c = new VerifyClient("https://api.example.com/", { clientId: "id", clientSecret: "secret", fetch: f, now: () => NOW });
  await c.createSession({ idempotencyKey: "k-1", customerReference: "cust", country: "GB", purposeCode: "customer_onboarding", expectedName: "Anna Mueller" });
  await c.getDecision("vfs_1");
  assert.equal(calls.filter((x) => x.url.endsWith("/oauth2/token")).length, 1); // cached
  const create = calls.find((x) => x.url.endsWith("/verification-sessions"));
  assert.equal(create.init.headers.authorization, "Bearer tok");
  assert.equal(create.init.headers["idempotency-key"], "k-1");
  assert.equal(JSON.parse(create.init.body).expected_name, "Anna Mueller");
  assert.ok(!String(c).includes("secret") && !String(c).includes("tok"));
});

test("a create without an idempotency key is refused before anything is sent", () => {
  const { f, calls } = fakeFetch(() => ({}));
  const c = new VerifyClient("https://api.example.com", { clientId: "id", clientSecret: "s", fetch: f });
  assert.throws(() => c.createSession({ customerReference: "c", country: "GB", purposeCode: "customer_onboarding" }), /idempotencyKey is required/);
  assert.equal(calls.length, 0);
});

test("a 401 renews the token once and retries once, and an API error keeps its own code", async () => {
  let tokens = 0;
  const { f } = fakeFetch((url, _init, n) => {
    if (url.endsWith("/oauth2/token")) return { json: { access_token: `tok${++tokens}`, expires_in: 900 } };
    return n <= 2 ? { status: 401, json: { error: { code: "AUTH_INVALID" } } } : { json: { ok: true } };
  });
  const c = new VerifyClient("https://api.example.com", { clientId: "id", clientSecret: "s", fetch: f, now: () => NOW });
  assert.deepEqual(await c.whoami(), { ok: true });
  assert.equal(tokens, 2);

  const bad = fakeFetch((url) => (url.endsWith("/oauth2/token") ? { json: { access_token: "t", expires_in: 900 } } : { status: 409, json: { error: { code: "INVALID_IDEMPOTENCY_REUSE", message: "used", retryable: false } } }));
  const c2 = new VerifyClient("https://api.example.com", { clientId: "id", clientSecret: "s", fetch: bad.f, now: () => NOW });
  await assert.rejects(c2.getSession("vfs_1"), (e) => e instanceof VerifyError && e.code === "INVALID_IDEMPOTENCY_REUSE" && e.status === 409 && e.retryable === false);
});

test("the own-screens calls send what the API reads and encode the photographs", async () => {
  const { f, calls } = fakeFetch((url) => (url.endsWith("/oauth2/token") ? { json: { access_token: "tok", expires_in: 900 } } : { json: {} }));
  const c = new VerifyClient("https://api.example.com", { clientId: "id", clientSecret: "s", fetch: f, now: () => NOW });
  await c.captureRequirements("vfs_1");
  await c.captureConsent("vfs_1", { consented: true, noticeVersion: "v1", noticeShown: true });
  await c.captureNonce("vfs_1");
  await c.capture("vfs_1", { nonce: "n-12345678", document: Buffer.from("doc"), selfie: Buffer.from("face"), livenessFrames: [{ tMs: 0, image: Buffer.from("f0") }] });
  const sent = calls.filter((x) => !x.url.endsWith("/oauth2/token"));
  assert.deepEqual(sent.map((x) => [x.init.method, x.url.split("/vfs_1")[1]]), [["GET", "/capture-requirements"], ["POST", "/capture-consent"], ["POST", "/capture-nonce"], ["POST", "/capture"]]);
  assert.deepEqual(JSON.parse(sent[1].init.body), { consented: true, notice_version: "v1", notice_shown: true });
  const body = JSON.parse(sent[3].init.body);
  assert.deepEqual(Object.keys(body).sort(), ["captured_at", "image_base64", "liveness_frames", "nonce", "selfie_base64"]);
  assert.equal(Buffer.from(body.image_base64, "base64").toString(), "doc");
  assert.equal(body.liveness_frames[0].t_ms, 0);
});
