// Zoiko iD Verify API: a client for a partner's SERVER, and the check for a signed webhook delivery. Node 20 or newer, no dependencies.
//
// Rules this client keeps, all from the API contract (the same as the Python package):
// - it holds a client id and a client secret, and it must run on your server, never in a web page or a mobile app;
// - the token is cached and renewed shortly before it ends; a 401 on a call renews it once and retries that call once;
// - every POST that makes something takes a REQUIRED idempotencyKey: a retry reuses the same key, so the key is yours and is never made up behind your back;
// - an error answer becomes a VerifyError carrying the API's own code and the HTTP status. A result is never guessed.
import { createHash, createPublicKey, verify } from "node:crypto";

const PREFIX = "/v1/verify-api";
const RENEW_BEFORE = 60; // seconds before a token ends that it is renewed

export class VerifyError extends Error {
  constructor(code, status, detail = "", retryable = false) {
    super(detail ? `${code}: ${detail}` : code);
    this.name = "VerifyError";
    this.code = code;
    this.status = status;
    this.detail = detail;
    this.retryable = retryable;
  }
}

async function readError(res) {
  try {
    const err = (await res.json()).error ?? {};
    return new VerifyError(String(err.code ?? "ERROR"), res.status, String(err.message ?? ""), Boolean(err.retryable ?? (res.status >= 500 || res.status === 429)));
  } catch {
    return new VerifyError("ERROR", res.status, "The answer could not be read.", res.status >= 500);
  }
}

export class VerifyClient {
  /** @param {string} baseUrl the cell's address, for example https://api.example.com
   *  @param {{ clientId: string, clientSecret: string, fetch?: typeof fetch, now?: () => number }} options */
  constructor(baseUrl, { clientId, clientSecret, fetch: f = globalThis.fetch, now = () => Date.now() / 1000 }) {
    if (!clientId || !clientSecret) throw new Error("give a clientId and a clientSecret");
    this.base = baseUrl.replace(/\/+$/, "");
    this.clientId = clientId;
    this.secret = clientSecret;
    this.fetch = f;
    this.now = now;
    this.token = null;
    this.expiresAt = 0;
  }

  toString() {
    return `VerifyClient(${this.base}, ${this.clientId})`; // never shows a secret or a token
  }

  async ensureToken(force = false) {
    if (!force && this.token && this.now() < this.expiresAt - RENEW_BEFORE) return this.token;
    const res = await this.fetch(`${this.base}${PREFIX}/oauth2/token`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ grant_type: "client_credentials", client_id: this.clientId, client_secret: this.secret }),
    });
    if (res.status !== 200) throw await readError(res);
    const answer = await res.json();
    this.token = String(answer.access_token);
    this.expiresAt = this.now() + Number(answer.expires_in ?? 900);
    return this.token;
  }

  async call(method, path, body, { idempotencyKey, query } = {}) {
    let url = `${this.base}${PREFIX}${path}`;
    if (query) {
      const q = new URLSearchParams(Object.entries(query).filter(([, v]) => v != null).map(([k, v]) => [k, String(v)]));
      if ([...q].length) url += `?${q}`;
    }
    for (const attempt of [0, 1]) {
      const headers = { authorization: `Bearer ${await this.ensureToken(attempt === 1)}`, accept: "application/json" };
      if (body !== undefined) headers["content-type"] = "application/json";
      if (idempotencyKey) headers["idempotency-key"] = idempotencyKey;
      const res = await this.fetch(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
      if (res.status === 401 && attempt === 0) {
        this.token = null; // renew once and retry that call once
        continue;
      }
      if (res.status >= 400) throw await readError(res);
      return res.status === 204 ? null : res.json();
    }
    throw new VerifyError("AUTH_INVALID", 401, "The token could not be renewed.");
  }

  whoami() {
    return this.call("GET", "/whoami");
  }

  /** Start a verification. `launch_url` is in this answer ONCE: send the customer to it. A created session is not an identity approval.
   *  `expectedName` (production live checks only) is the person's full name as you hold it: the document must carry it, so the person is not asked to type one.
   *  Zoiko iD keeps it only until the person has finished and never returns it. */
  createSession({ idempotencyKey, customerReference, country, purposeCode, workflowId, workflowVersion, region, locale, returnOrigin, metadata, expectedName }) {
    if (!idempotencyKey) throw new Error("idempotencyKey is required: reuse the same one when you retry");
    const body = { customer_reference: customerReference, country, purpose_code: purposeCode };
    for (const [k, v] of [["workflow_id", workflowId], ["workflow_version", workflowVersion], ["region", region], ["locale", locale], ["return_origin", returnOrigin], ["metadata", metadata], ["expected_name", expectedName]]) {
      if (v !== undefined && v !== null) body[k] = v;
    }
    return this.call("POST", "/verification-sessions", body, { idempotencyKey });
  }

  getSession(sessionId) {
    return this.call("GET", `/verification-sessions/${encodeURIComponent(sessionId)}`);
  }

  /** The decision, with its `assurance` and the `checks` that actually ran. Read both before acting on a customer. */
  getDecision(sessionId) {
    return this.call("GET", `/verification-sessions/${encodeURIComponent(sessionId)}/decision`);
  }

  // Your own screens (scope verifications:capture, production only): take the photographs in your own page instead of sending the person the launch_url.
  // In order: captureRequirements, captureConsent, captureNonce, capture.

  /** The notice to show the person (`notice`, `notice_version`), `attempts_left`, whether head turns are asked for (`liveness`) and whose name is checked (`name`). */
  captureRequirements(sessionId) {
    return this.call("GET", `/verification-sessions/${encodeURIComponent(sessionId)}/capture-requirements`);
  }

  /** Record the person's answer. `noticeShown` is your statement that they saw the whole notice before answering. A refusal ends the session. */
  captureConsent(sessionId, { consented, noticeVersion, noticeShown }) {
    const body = { consented, notice_version: noticeVersion, notice_shown: noticeShown };
    return this.call("POST", `/verification-sessions/${encodeURIComponent(sessionId)}/capture-consent`, body);
  }

  /** The one-time `nonce` the next capture must carry, and when head turns are asked for, their order (`challenge`). Ask again before every attempt. */
  captureNonce(sessionId) {
    return this.call("POST", `/verification-sessions/${encodeURIComponent(sessionId)}/capture-nonce`, {});
  }

  /** Send the two photographs (JPEG or PNG Buffers) from your server. `livenessFrames` are `{ tMs, image }` recorded while the person turned their head.
   *  `{ done: false, retry: true, reason }` means take another: ask for a new nonce first. `{ done: true }` means nothing more is needed from the person:
   *  read getDecision or wait for the webhook. It is not an approval. */
  capture(sessionId, { nonce, document, selfie, capturedAt = new Date(), name, number, birthDate, livenessFrames }) {
    const b64 = (bytes) => Buffer.from(bytes).toString("base64");
    const body = { nonce, captured_at: capturedAt.toISOString(), image_base64: b64(document), selfie_base64: b64(selfie) };
    for (const [k, v] of [["name", name], ["number", number], ["birth_date", birthDate]]) {
      if (v !== undefined && v !== null) body[k] = v;
    }
    if (livenessFrames) body.liveness_frames = livenessFrames.map((f) => ({ t_ms: f.tMs, image_base64: b64(f.image) }));
    return this.call("POST", `/verification-sessions/${encodeURIComponent(sessionId)}/capture`, body);
  }
}

// ------------------------------------------------------------------------------------------------ webhooks (RFC 9421 message signature, RFC 9530 content digest)

export const SIGNED_COMPONENTS = ["@method", "@authority", "@target-uri", "content-type", "content-digest", "x-zoiko-event-id"];
export const MAX_SIGNATURE_AGE = 300; // seconds a signature's `created` is accepted for

export class WebhookError extends Error {
  constructor(code) {
    super(code);
    this.name = "WebhookError";
    this.code = code;
  }
}

// the part of the address between "//" and the next "/", "?" or "#": the same text Python's urlsplit calls netloc, so a default port written in the address is kept
const netloc = (url) => /^[A-Za-z][A-Za-z0-9+.-]*:\/\/([^/?#]*)/.exec(url)?.[1] ?? "";

export const contentDigest = (body) => `sha-256=:${createHash("sha256").update(body).digest("base64")}:`;

/** Check one delivery. `url` is exactly the address you registered, `body` the EXACT raw bytes received (a Buffer), `headers` the request headers, `keys` the published signing keys
 *  (GET /v1/webhooks/signing-keys). Returns the event id when the delivery is genuine; throws WebhookError otherwise. There is no unsigned path: a missing, stale, altered
 *  or wrongly keyed delivery is refused. Deliveries can arrive twice or out of order: deduplicate on the event id. */
export function verifyWebhook({ url, body, headers, keys, now = Date.now() / 1000, maxAge = MAX_SIGNATURE_AGE }) {
  const h = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), Array.isArray(v) ? v.join(", ") : v]));
  const input = h["signature-input"];
  const signature = h["signature"];
  if (!input || !signature) throw new WebhookError("WEBHOOK_SIGNATURE_MISSING");
  const m = /^zid=(\(.*\));created=(\d+);keyid="([^"]+)"$/.exec(input);
  if (!m || !signature.startsWith("zid=:") || !signature.endsWith(":")) throw new WebhookError("WEBHOOK_SIGNATURE_MALFORMED");
  const [, components, createdText, keyId] = m;
  const created = Number(createdText);
  if (components !== `(${SIGNED_COMPONENTS.map((c) => `"${c}"`).join(" ")})`) throw new WebhookError("WEBHOOK_SIGNATURE_MALFORMED"); // one that covers less is not accepted
  if (Math.abs(now - created) > maxAge) throw new WebhookError("WEBHOOK_SIGNATURE_STALE");
  if (h["content-digest"] !== contentDigest(body)) throw new WebhookError("WEBHOOK_DIGEST_MISMATCH");
  const jwk = keys.find((k) => k.kid === keyId);
  if (!jwk) throw new WebhookError("WEBHOOK_KEY_UNKNOWN"); // a retired key is gone: no fallback
  const values = {
    "@method": "POST",
    "@authority": netloc(url).toLowerCase(),
    "@target-uri": url,
    "content-type": h["content-type"] ?? "",
    "content-digest": h["content-digest"],
    "x-zoiko-event-id": h["x-zoiko-event-id"] ?? "",
  };
  const base = SIGNED_COMPONENTS.map((c) => `"${c}": ${values[c]}`).join("\n") + `\n"@signature-params": ${components};created=${created};keyid="${keyId}"`;
  let ok = false;
  try {
    const key = createPublicKey({ key: jwk, format: "jwk" });
    const raw = Buffer.from(signature.slice("zid=:".length, -1), "base64");
    if (jwk.kty === "EC" && jwk.crv === "P-256") ok = raw.length === 64 && verify("sha256", Buffer.from(base), { key, dsaEncoding: "ieee-p1363" }, raw);
    else if (jwk.kty === "OKP" && jwk.crv === "Ed25519") ok = verify(null, Buffer.from(base), key, raw);
  } catch {
    ok = false;
  }
  if (!ok) throw new WebhookError("WEBHOOK_SIGNATURE_INVALID");
  return values["x-zoiko-event-id"];
}
