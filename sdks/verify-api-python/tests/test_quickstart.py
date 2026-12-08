"""The quickstart example's webhook receiver, run for real against deliveries signed the way the platform signs them."""

from __future__ import annotations

import importlib.util
import json
import socket
import threading
import time
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer
from pathlib import Path
from typing import Any

import pytest
from test_webhook import ed_key, sign

APP = Path(__file__).resolve().parents[1] / "examples" / "quickstart" / "app.py"


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


@pytest.fixture
def server(monkeypatch: pytest.MonkeyPatch) -> Any:
    port = free_port()
    monkeypatch.setenv("ZOIKO_API_URL", "https://api.example.test")
    monkeypatch.setenv("ZOIKO_CLIENT_ID", "zpc_test")
    monkeypatch.setenv("ZOIKO_CLIENT_SECRET", "not-a-real-secret")
    monkeypatch.delenv("ZOIKO_PRIVATE_KEY_FILE", raising=False)
    monkeypatch.setenv("ZOIKO_WEBHOOK_URL", f"http://127.0.0.1:{port}/webhooks/zoiko")
    spec = importlib.util.spec_from_file_location("quickstart_app", APP)
    assert spec and spec.loader
    app = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(app)
    key, jwk = ed_key()
    app.signing_keys[:] = [jwk]
    httpd = ThreadingHTTPServer(("127.0.0.1", port), app.Handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    try:
        yield app, key, f"http://127.0.0.1:{port}/webhooks/zoiko"
    finally:
        httpd.shutdown()
        httpd.server_close()


def deliver(url: str, key: Any, body: dict[str, Any], event_id: str, *, tamper: bool = False) -> int:
    raw = json.dumps(body).encode()
    headers = sign(key, body=raw, url=url, created=int(time.time()), event_id=event_id)
    if tamper:
        raw = raw.replace(b"verified", b"approved!")
    req = urllib.request.Request(url, data=raw, headers=headers, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=5) as r:
            return int(r.status)
    except urllib.error.HTTPError as e:
        return int(e.code)


def event(kind: str, **data: Any) -> dict[str, Any]:
    return {"specversion": "1.0", "type": f"com.zoiko.id.verification.api.{kind}.v1", "data": {"session_id": "zvs_1", **data}}


def test_a_signed_decision_is_believed_a_repeat_is_ignored_and_an_older_version_never_replaces_a_newer(server: Any) -> None:
    app, key, url = server
    assert deliver(url, key, event("session_progress", status="opened"), "evt_1") == 200
    assert app.progress["zvs_1"] == "opened"
    decided = event("session_decided", status="completed", outcome="verified", decision_version=2)
    assert deliver(url, key, decided, "evt_2") == 200
    assert app.latest["zvs_1"]["outcome"] == "verified"
    assert deliver(url, key, decided, "evt_2") == 200  # the same event twice: handled once
    older = event("session_decided", status="completed", outcome="not_verified", decision_version=1)
    assert deliver(url, key, older, "evt_3") == 200
    assert app.latest["zvs_1"]["decision_version"] == 2 and app.latest["zvs_1"]["outcome"] == "verified"


def test_an_altered_or_unsigned_delivery_is_refused_and_nothing_in_it_is_believed(server: Any) -> None:
    app, key, url = server
    decided = event("session_decided", status="completed", outcome="verified", decision_version=1)
    assert deliver(url, key, decided, "evt_9", tamper=True) == 401
    req = urllib.request.Request(url, data=json.dumps(decided).encode(), method="POST")
    with pytest.raises(urllib.error.HTTPError) as e:
        urllib.request.urlopen(req, timeout=5)
    assert e.value.code == 401
    assert "zvs_1" not in app.latest
