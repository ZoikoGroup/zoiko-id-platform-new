// A small, complete example: start a verification for one of your customers, receive the signed result, and show it.
// Run it on a server you control (see README.md). Node 20 or newer, nothing to install.
//
//   GET  /                  a page with one button: "Verify me"
//   POST /start             creates a session and sends the customer to Zoiko iD's page (the launch link is shown once)
//   POST /webhooks/zoiko    where Zoiko iD sends events. The signature is checked BEFORE anything is believed.
//   GET  /result?session=   what this example has learned about one session
//
// It keeps in memory (a real project would use its own database) the highest decision_version seen per session and the event ids already handled.
// A webhook says that something happened. Act on a customer only from a DECISION, and read its `assurance` and `checks` first.
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:http";

import { VerifyClient, VerifyError, WebhookError, verifyWebhook } from "../../src/index.js";

// read KEY=value lines from .env into the environment (values already set in the environment win)
if (existsSync(".env")) {
  for (const line of readFileSync(".env", "utf8").split(/\r?\n/)) {
    const t = line.trim();
    const i = t.indexOf("=");
    if (t && !t.startsWith("#") && i > 0) process.env[t.slice(0, i).trim()] ??= t.slice(i + 1).trim();
  }
}
const need = (k) => process.env[k] ?? (console.error(`${k} is missing: copy .env.example to .env and fill it in`), process.exit(1));
const API = need("ZOIKO_API_URL").replace(/\/+$/, "");
const WEBHOOK_URL = need("ZOIKO_WEBHOOK_URL"); // exactly as registered: the signature covers it
const client = new VerifyClient(API, { clientId: need("ZOIKO_CLIENT_ID"), clientSecret: need("ZOIKO_CLIENT_SECRET") });

let signingKeys = [];
const seenEvents = new Set();
const latest = new Map(); // sessionId -> { decisionVersion, outcome, status }
const progress = new Map(); // sessionId -> how far the customer got (created, opened, capture_started, submitted, action_required)

/** The public keys deliveries are signed with. Refresh when a delivery names a key id you do not have. */
async function refreshSigningKeys() {
  const res = await fetch(`${API}/v1/webhooks/signing-keys`);
  signingKeys = (await res.json()).keys;
}

function handleEvent(event) {
  const kind = String(event.type ?? "");
  const data = event.data ?? {};
  const sid = data.session_id;
  if (!sid) return;
  if (kind.endsWith("session_progress.v1")) progress.set(sid, String(data.status));
  else if (kind.endsWith("session_decided.v1")) {
    const version = Number(data.decision_version ?? 0);
    if (version >= (latest.get(sid)?.decisionVersion ?? 0)) latest.set(sid, { decisionVersion: version, outcome: data.outcome, status: data.status }); // deliveries can arrive twice or out of order
  } else if (kind.endsWith("session_closed.v1") && !latest.has(sid)) latest.set(sid, { decisionVersion: 0, outcome: null, status: data.status });
}

const escape = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const send = (res, code, body, headers = {}) => {
  res.writeHead(code, { "content-type": "text/html; charset=utf-8", ...headers });
  res.end(body);
};
const readBody = (req) => new Promise((resolve, reject) => {
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => resolve(Buffer.concat(chunks)));
  req.on("error", reject);
});

const server = createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  try {
    if (req.method === "GET" && url.pathname === "/") {
      return send(res, 200, "<h1>Verify yourself</h1><form method=post action=/start><button>Verify me</button></form>");
    }
    if (req.method === "GET" && url.pathname === "/result") {
      const sid = url.searchParams.get("session") ?? "";
      if (!latest.has(sid)) return send(res, 200, `<p>Session ${escape(sid)}: ${escape(progress.get(sid) ?? "not started")}. No decision yet.</p><p>Refresh in a moment.</p>`);
      // the decision call returns the same answer as the webhook, and is the place to read assurance and checks
      const decision = await client.getDecision(sid);
      return send(res, 200, `<h1>Result: ${escape(decision.outcome)}</h1><pre>${escape(JSON.stringify(decision, null, 2))}</pre>`);
    }
    if (req.method === "POST" && url.pathname === "/start") {
      await readBody(req);
      const session = await client.createSession({
        idempotencyKey: `quickstart-${randomUUID()}`,
        customerReference: `customer-${randomUUID().slice(0, 8)}`, // your own id for the customer, not an identity
        country: process.env.VERIFY_COUNTRY ?? "GB",
        purposeCode: process.env.VERIFY_PURPOSE ?? "customer_onboarding",
        // expectedName: "Anna Mueller", // production live checks: the name you hold for this person. The document must carry it, so nobody types one.
      });
      progress.set(session.session_id, "created");
      return send(res, 303, "", { location: session.launch_url }); // launch_url is shown once, by create. Send the customer to it.
    }
    if (req.method === "POST" && url.pathname === "/webhooks/zoiko") {
      const body = await readBody(req); // the EXACT bytes: the signature covers them, so never re-serialise before checking
      const check = () => verifyWebhook({ url: WEBHOOK_URL, body, headers: req.headers, keys: signingKeys });
      let eventId;
      try {
        if (!signingKeys.length) await refreshSigningKeys();
        try {
          eventId = check();
        } catch (e) {
          if (!(e instanceof WebhookError) || e.code !== "WEBHOOK_KEY_UNKNOWN") throw e;
          await refreshSigningKeys(); // a new key was published: fetch and check once more
          eventId = check();
        }
      } catch (e) {
        if (e instanceof WebhookError) return send(res, 401, e.code, { "content-type": "text/plain" }); // unsigned, stale, altered or signed by a retired key: believe nothing in it
        throw e;
      }
      if (!seenEvents.has(eventId)) {
        seenEvents.add(eventId);
        handleEvent(JSON.parse(body.toString("utf8")));
      }
      return send(res, 200, "ok", { "content-type": "text/plain" }); // answer quickly: do slow work elsewhere
    }
    send(res, 404, "not found");
  } catch (e) {
    if (e instanceof VerifyError) return send(res, 502, `<p>The Verify API said: ${escape(e.code)}</p>`);
    console.error(e);
    send(res, 500, "error");
  }
});

const port = Number(process.env.PORT ?? 8080);
server.listen(port, () => console.log(`listening on :${port}`));
