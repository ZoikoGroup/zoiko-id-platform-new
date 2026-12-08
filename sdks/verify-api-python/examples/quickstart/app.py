"""A small, complete example: start a verification for one of your customers, receive the signed result, and show it.

Run it on a server you control (see README.md). It uses only the standard library and the `zoiko_verify` package.

  GET  /                  a page with one button: "Verify me"
  POST /start             creates a session and sends the customer to Zoiko iD's page (the launch link is shown once)
  POST /webhooks/zoiko    where Zoiko iD sends events. The signature is checked BEFORE anything is believed.
  GET  /result?session=   what this example has learned about one session

What it keeps in memory (a real project would use its own database): the highest decision_version seen per session, and the event ids already handled.
A webhook is a message that something happened. Act on a customer only from a DECISION, and read its `assurance` and `checks` first.
"""

from __future__ import annotations

import html
import json
import os
import urllib.request
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urlsplit

from zoiko_verify import VerifyClient, VerifyError, WebhookError, verify_webhook


def load_env(path: str = ".env") -> None:
    """Read KEY=value lines from .env into the environment (values already set in the environment win)."""
    p = Path(path)
    if not p.exists():
        return
    for line in p.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if line and not line.startswith("#") and "=" in line:
            k, v = line.split("=", 1)
            os.environ.setdefault(k.strip(), v.strip())


load_env()
API = os.environ["ZOIKO_API_URL"].rstrip("/")
WEBHOOK_URL = os.environ["ZOIKO_WEBHOOK_URL"]  # exactly as registered: the signature covers it


def make_client() -> VerifyClient:
    key_file = os.environ.get("ZOIKO_PRIVATE_KEY_FILE")
    if key_file:
        return VerifyClient(
            API,
            client_id=os.environ["ZOIKO_CLIENT_ID"],
            private_key_pem=Path(key_file).read_bytes(),
            key_id=os.environ.get("ZOIKO_KEY_ID"),
        )
    return VerifyClient(API, client_id=os.environ["ZOIKO_CLIENT_ID"], client_secret=os.environ["ZOIKO_CLIENT_SECRET"])


client = make_client()
signing_keys: list[dict[str, Any]] = []
seen_events: set[str] = set()
latest: dict[str, dict[str, Any]] = {}  # session_id -> {"decision_version": int, "outcome": str, "status": str}
progress: dict[str, str] = {}  # session_id -> how far the customer got (created, opened, capture_started, submitted, action_required)


def refresh_signing_keys() -> None:
    """The public keys deliveries are signed with. Refresh when a delivery names a key id you do not have."""
    with urllib.request.urlopen(f"{API}/v1/webhooks/signing-keys", timeout=10) as r:  # nosec - your own configured address
        signing_keys[:] = json.loads(r.read())["keys"]


def handle_event(event: dict[str, Any]) -> None:
    kind = str(event.get("type", ""))
    data = event.get("data") or {}
    sid = data.get("session_id")
    if not sid:
        return
    if kind.endswith("session_progress.v1"):
        progress[sid] = str(data.get("status"))
    elif kind.endswith("session_decided.v1"):
        version = int(data.get("decision_version") or 0)
        if version >= latest.get(sid, {}).get("decision_version", 0):  # deliveries can arrive twice or out of order
            latest[sid] = {"decision_version": version, "outcome": data.get("outcome"), "status": data.get("status")}
    elif kind.endswith("session_closed.v1"):
        latest.setdefault(sid, {"decision_version": 0, "outcome": None, "status": data.get("status")})


class Handler(BaseHTTPRequestHandler):
    def _send(self, code: int, body: str, content_type: str = "text/html; charset=utf-8", headers: dict[str, str] | None = None) -> None:
        raw = body.encode()
        self.send_response(code)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(raw)))
        for k, v in (headers or {}).items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(raw)

    def do_GET(self) -> None:  # noqa: N802
        url = urlsplit(self.path)
        if url.path == "/":
            self._send(200, "<h1>Verify yourself</h1><form method=post action=/start><button>Verify me</button></form>")
        elif url.path == "/result":
            sid = (parse_qs(url.query).get("session") or [""])[0]
            seen = latest.get(sid)
            where = progress.get(sid, "not started")
            if seen is None:
                self._send(200, f"<p>Session {html.escape(sid)}: {html.escape(where)}. No decision yet.</p><p>Refresh in a moment.</p>")
                return
            # the decision call returns the same answer as the webhook, and is the place to read assurance and checks
            try:
                decision = client.get_decision(sid)
            except VerifyError as e:
                self._send(502, f"<p>Could not read the decision: {html.escape(e.code)}</p>")
                return
            self._send(200, f"<h1>Result: {html.escape(str(decision.get('outcome')))}</h1><pre>{html.escape(json.dumps(decision, indent=2))}</pre>")
        else:
            self._send(404, "not found")

    def do_POST(self) -> None:  # noqa: N802
        n = int(self.headers.get("Content-Length") or 0)
        raw = self.rfile.read(n)  # the EXACT bytes: the signature covers them, so never re-serialise before checking
        path = urlsplit(self.path).path
        if path == "/start":
            session = client.create_session(
                idempotency_key=f"quickstart-{uuid.uuid4().hex}",
                customer_reference=f"customer-{uuid.uuid4().hex[:8]}",  # your own id for the customer, not an identity
                country=os.environ.get("VERIFY_COUNTRY", "GB"),
                purpose_code=os.environ.get("VERIFY_PURPOSE", "customer_onboarding"),
            )
            progress[session["session_id"]] = "created"
            # launch_url is shown once, by create. Send the customer to it.
            self._send(303, "", headers={"Location": session["launch_url"]})
        elif path == "/webhooks/zoiko":
            try:
                if not signing_keys:
                    refresh_signing_keys()
                try:
                    event_id = verify_webhook(url=WEBHOOK_URL, body=raw, headers=dict(self.headers), keys=signing_keys)
                except WebhookError as e:
                    if e.code != "WEBHOOK_KEY_UNKNOWN":
                        raise
                    refresh_signing_keys()  # a new key was published: fetch and check once more
                    event_id = verify_webhook(url=WEBHOOK_URL, body=raw, headers=dict(self.headers), keys=signing_keys)
            except WebhookError as e:
                self._send(401, e.code, "text/plain")  # unsigned, stale, altered or signed by a retired key: believe nothing in it
                return
            if event_id not in seen_events:
                seen_events.add(event_id)
                handle_event(json.loads(raw))
            self._send(200, "ok", "text/plain")  # answer quickly: do slow work elsewhere
        else:
            self._send(404, "not found")


if __name__ == "__main__":
    port = int(os.environ.get("PORT", "8080"))
    print(f"listening on :{port}")
    ThreadingHTTPServer(("0.0.0.0", port), Handler).serve_forever()  # nosec - an example
