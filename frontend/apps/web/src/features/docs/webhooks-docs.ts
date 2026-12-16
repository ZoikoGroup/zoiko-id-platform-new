import { ALL_EVENTS } from "./webhook-events";
import type { Section } from "./verify-api-docs";

/** The public webhook guide: how a developer's server receives, checks and answers a Zoiko iD delivery.
 * Every fact here is the one the cell enforces (webhook/domain/webhooks.py): the signed parts, the label, the age limit, the endpoint rules and the retry steps. */

const lines = (...l: string[]): string => l.join("\n");

export const WEBHOOK_SECTIONS: Section[] = [
  {
    id: "overview",
    title: "How webhooks work",
    blocks: [
      { kind: "p", text: "A webhook is how Zoiko iD tells your server that something happened, for example that a verification has a decision. We send an HTTPS POST to an address you register. The body is a CloudEvents 1.0 JSON message with the details in data." },
      { kind: "list", items: [
        "Register the address in the console: Developers, then Webhooks (on the identity verification page) or Readiness, then Endpoints. Choose the events it receives.",
        "Every delivery is signed. Check the signature before you trust a message, because anyone can send a request to a public address.",
        "Answer 2xx as soon as you have stored the message. Do the slow work afterwards.",
        "The same event can arrive more than once and out of order. Use the event id to ignore a repeat.",
      ] },
    ],
  },
  {
    id: "endpoint",
    title: "The address you register",
    blocks: [
      { kind: "table", head: ["Rule", "Detail"], rows: [
        ["HTTPS only", "http:// addresses are refused."],
        ["A name, not an IP address", "Use a DNS name such as hooks.example.com. A literal IP address is refused."],
        ["Port", "443 (the default) or 8443."],
        ["No user name, password or #fragment", "Put nothing secret in the address. Authenticate us by the signature."],
        ["Must be public", "Every address the name resolves to is checked when you register and again before each delivery. Private, loopback, link-local (including cloud metadata), shared and reserved ranges are refused, so a local test server needs a public tunnel."],
        ["Redirects", "Never followed. A 301 or 302 counts as a failed delivery."],
        ["410 Gone", "Answer 410 and the address is switched off."],
      ] },
    ],
  },
  {
    id: "headers",
    title: "What each delivery carries",
    blocks: [
      { kind: "table", head: ["Header", "Meaning"], rows: [
        ["Content-Type", "application/cloudevents+json"],
        ["Content-Digest", "sha-256=:BASE64:, the SHA-256 of the exact body bytes (RFC 9530)."],
        ["Signature-Input", "What was signed and when. Looks like zid=(...);created=1767225600;keyid=\"KEY-ID\""],
        ["Signature", "zid=:BASE64:, an Ed25519 signature (RFC 9421). The label is always zid."],
        ["X-Zoiko-Event-ID", "The event's id. It is also the id inside the body. Use it to ignore repeats."],
        ["X-Zoiko-Delivery-ID", "This attempt's id. It changes on every retry; the event id does not."],
      ] },
    ],
  },
  {
    id: "verify",
    title: "Check the signature",
    blocks: [
      { kind: "p", text: "Fetch the public keys once and cache them: GET /v1/webhooks/signing-keys on your Zoiko iD API address. It needs no sign-in. Each key has a kid; the signature's keyid names the one to use. During a key change two keys are listed for a while. A key that is no longer listed is retired, and a delivery signed with it must be refused." },
      { kind: "list", items: [
        "Refuse a delivery with no Signature or Signature-Input.",
        "Refuse it if created is more than 5 minutes from your clock. That stops an old copy being replayed.",
        "Recompute the SHA-256 of the raw body and compare it with Content-Digest. Use the bytes you received, not a re-serialised copy.",
        "Rebuild the signed text exactly as below, then verify the signature with the Ed25519 key whose kid equals keyid.",
        "Only then read the JSON.",
      ] },
      { kind: "code", caption: "The text that is signed: one line for each part, then the parameters line. @authority is the host (and port) of the address you registered; @target-uri is the whole address.", examples: [
        { lang: "node", code: lines(
          "\"@method\": POST",
          "\"@authority\": hooks.example.com",
          "\"@target-uri\": https://hooks.example.com/zoiko/verification",
          "\"content-type\": application/cloudevents+json",
          "\"content-digest\": sha-256=:BASE64:",
          "\"x-zoiko-event-id\": EVENT-ID",
          "\"@signature-params\": (\"@method\" \"@authority\" \"@target-uri\" \"content-type\" \"content-digest\" \"x-zoiko-event-id\");created=1767225600;keyid=\"KEY-ID\"",
        ) },
      ] },
      { kind: "code", caption: "A complete check in Node.js 20+. keys is the list from /v1/webhooks/signing-keys; registeredUrl is the exact address you registered.", examples: [
        { lang: "node", code: lines(
          "import crypto from 'node:crypto';",
          "",
          "const COMPONENTS = ['@method', '@authority', '@target-uri', 'content-type', 'content-digest', 'x-zoiko-event-id'];",
          "",
          "export function checkDelivery({ registeredUrl, headers, rawBody, keys, nowSeconds = Math.floor(Date.now() / 1000) }) {",
          "  const input = headers['signature-input'];",
          "  const sig = headers['signature'];",
          "  if (!input || !sig) throw new Error('unsigned');",
          "  const m = /^zid=(\\(.*\\));created=(\\d+);keyid=\"([^\"]+)\"$/.exec(input);",
          "  if (!m || !sig.startsWith('zid=:') || !sig.endsWith(':')) throw new Error('malformed');",
          "  const [, list, created, keyid] = m;",
          "  if (Math.abs(nowSeconds - Number(created)) > 300) throw new Error('stale');",
          "",
          "  const digest = 'sha-256=:' + crypto.createHash('sha256').update(rawBody).digest('base64') + ':';",
          "  if (headers['content-digest'] !== digest) throw new Error('body changed');",
          "",
          "  const jwk = keys.find((k) => k.kid === keyid);",
          "  if (!jwk) throw new Error('unknown or retired key');",
          "",
          "  const url = new URL(registeredUrl);",
          "  const values = {",
          "    '@method': 'POST',",
          "    '@authority': url.host.toLowerCase(),",
          "    '@target-uri': registeredUrl,",
          "    'content-type': headers['content-type'] ?? '',",
          "    'content-digest': headers['content-digest'],",
          "    'x-zoiko-event-id': headers['x-zoiko-event-id'] ?? '',",
          "  };",
          "  const base = COMPONENTS.map((c) => `\"${c}\": ${values[c]}`).join('\\n')",
          "    + `\\n\"@signature-params\": ${list};created=${created};keyid=\"${keyid}\"`;",
          "",
          "  const key = crypto.createPublicKey({ key: jwk, format: 'jwk' });",
          "  const ok = crypto.verify(null, Buffer.from(base), key, Buffer.from(sig.slice(5, -1), 'base64'));",
          "  if (!ok) throw new Error('bad signature');",
          "  return headers['x-zoiko-event-id'];",
          "}",
        ) },
      ] },
      { kind: "note", tone: "warn", title: "Where it goes wrong", text: "Reading the body through a JSON parser before hashing it, using the address of a proxy instead of the address you registered, and treating the header names as case-sensitive are the three usual causes of a good delivery failing the check." },
    ],
  },
  {
    id: "answer",
    title: "Answering, repeats and retries",
    blocks: [
      { kind: "list", items: [
        "Answer any 2xx to say it arrived. Anything else, or no answer, is a failed attempt.",
        "A failed delivery is tried again after 30 seconds, 2 minutes, 10 minutes, 30 minutes, 2 hours, 6 hours, 12 hours, 24 hours, 48 hours and 72 hours, each time with a little random spread. If you send Retry-After, it is respected up to 1 hour.",
        "In the console, the delivery log shows each attempt and its answer, and a failed delivery can be replayed.",
        "Keep the ids of events you have handled and ignore a repeat. Where an event has a version, such as decision_version, keep the highest.",
        "Answer 2xx and then work. A receiver that takes long to answer is retried and sees the same event twice.",
      ] },
    ],
  },
  {
    id: "events",
    title: "Events for identity verification",
    blocks: [
      { kind: "p", text: "A Verify API application receives these. Subscribe the address to the ones you need. The full list your account may subscribe to is in the console when you register an address." },
      { kind: "table", head: ["Event type", "When"], rows: [
        ["com.zoiko.id.verification.api.session_decided.v1", "A verification got a decision. Act on this one."],
        ["com.zoiko.id.verification.api.session_closed.v1", "A verification ended with no decision: canceled or expired."],
        ["com.zoiko.id.verification.api.session_progress.v1", "How far the customer got: created, opened, capture_started, submitted or action_required. Never a decision."],
      ] },
      { kind: "note", tone: "info", title: "Acting on results", text: "Treat session_decided and the decision call as the only sources of a result. The progress event is for your own screens. A message from the sandbox says so in data.sandbox, so a test can never look like a live result." },
    ],
  },
  {
    id: "all-events",
    title: "Every event you can subscribe to",
    blocks: [
      { kind: "p", text: "These are all the event types an address may subscribe to today. Subscribe only to what you act on. Each message carries the id, type, time and a data object; none carries a document, a photograph or a score." },
      { kind: "table", head: ["Event type", "When"], rows: ALL_EVENTS.map(([t, d]) => [t, d]) },
    ],
  },
  {
    id: "test",
    title: "Test it before you go live",
    blocks: [
      { kind: "list", items: [
        "Create a sandbox verification and simulate an outcome (see the Verify API guide). The decision event reaches your address within seconds.",
        "In the console, Test shows whether your address received and verified a delivery. The go-live checklist needs a working address.",
        "Check three cases yourself: a changed body must be refused, an old copy must be refused, and the same event twice must act once.",
      ] },
    ],
  },
];
