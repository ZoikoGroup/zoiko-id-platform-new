"""Run ONE real live identity check end to end against a running platform, with real photographs, and print the decision (the real-photo test that unit tests cannot be).

    python tools/scripts/idv_live_e2e.py --document ID.jpg --selfie ME.jpg --country GB --purpose KYC --consent
        [--base-url http://localhost:8000] [--name "Ada Lovelace"] [--frames-dir DIR --fps 5]

Credentials come from the environment, never the command line: ZID_VERIFY_BASE_URL (or --base-url), ZID_VERIFY_CLIENT_ID and EITHER ZID_VERIFY_CLIENT_SECRET OR ZID_VERIFY_PRIVATE_KEY_FILE (+ ZID_VERIFY_KEY_ID).
They are the application credentials of a PRODUCTION application that has been through go-live: a sandbox application never reads photographs.

What it does, in the order a partner's own server would: create a session, read the notice and show it, record the person's consent, ask for the one-time capture value, send the document photograph and
the selfie (and, when the platform asks for a head-turn challenge, the recording), then poll for the decision. It prints the minimised decision only: outcome, assurance, checks and reason codes. No
photograph, name, number or capture value is printed or written anywhere by this command.

CONSENT is never given for anyone. --consent says: "I am the person in these photographs and I agree to the notice shown above". Use photographs of yourself or of someone who agreed. Without --consent the
command stops after showing the notice.

When the platform asks for the head-turn challenge (ZID_VERIFY_ACTIVE_LIVENESS=on) the order of turns is derived from the one-time capture value, so nobody can record it beforehand. The command prints the
order and waits; record the frames while doing exactly that, put them in a folder (about 12 to 16 stills, oldest first), and give the folder when asked (or pass --frames-dir if you are scripting it
against a build that does not ask).

Exit codes: 0 the session reached a decision, 2 consent was not given, 3 a bad input or a refusal by the platform, 4 no decision within --wait seconds."""

from __future__ import annotations

import argparse
import base64
import json
import os
import sys
import time
import uuid
from collections.abc import Callable
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

HERE = Path(__file__).resolve()
sys.path.insert(0, str(HERE.parents[2] / "sdks" / "verify-api-python" / "src"))

from zoiko_verify import VerifyClient, VerifyError  # noqa: E402

EXT = {".jpg", ".jpeg", ".png"}
FINAL = {"verified", "not_verified", "rejected", "failed", "inconclusive", "expired", "canceled", "cancelled"}


class Stop(Exception):
    def __init__(self, code: int, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


def b64(path: Path) -> str:
    try:
        return base64.b64encode(path.read_bytes()).decode()
    except OSError as e:
        raise Stop(3, f"cannot read {path}: {e}") from e


def frames_from(folder: Path, fps: float) -> list[dict[str, object]]:
    files = sorted(f for f in folder.iterdir() if f.suffix.lower() in EXT) if folder.is_dir() else []
    if not files:
        raise Stop(3, f"no frames in {folder}")
    if fps <= 0:
        raise Stop(3, "--fps must be above zero")
    return [{"t_ms": round(i * 1000 / fps), "image_base64": b64(f)} for i, f in enumerate(files)]


def call(client: VerifyClient, method: str, path: str, body: dict[str, Any] | None = None, key: str | None = None) -> dict[str, Any]:
    try:
        return client._call(method, path, body, idempotency_key=key)  # type: ignore[no-any-return]  # noqa: SLF001  (the SDK has no capture methods yet)
    except VerifyError as e:
        raise Stop(3, f"the platform refused: {e}") from e


def run(
    client: VerifyClient,
    *,
    document: Path,
    selfie: Path,
    country: str,
    purpose: str,
    consent: bool,
    name: str | None,
    frames_dir: Path | None,
    fps: float,
    wait: int,
    out: Callable[[str], None] = print,
    ask: Callable[[str], str] = input,
    sleep: Callable[[float], None] = time.sleep,
) -> dict[str, Any]:
    doc_b64 = b64(document)
    selfie_b64 = b64(selfie)
    created = call(client, "POST", "/verification-sessions", {"customer_reference": f"e2e-{uuid.uuid4().hex[:12]}", "country": country, "purpose_code": purpose}, key=f"e2e-{uuid.uuid4().hex}")
    sid = str(created["session_id"])
    out(f"session {sid} created")
    req = call(client, "GET", f"/verification-sessions/{sid}/capture-requirements")
    out("--- the notice the person must be shown ---")
    for line in req.get("notice", []):
        out(f"  {line}")
    out("--- end of notice ---")
    if not consent:
        call(client, "POST", f"/verification-sessions/{sid}:cancel", {})
        raise Stop(2, "no consent given (--consent): the session was cancelled and nothing was sent")
    call(client, "POST", f"/verification-sessions/{sid}/capture-consent", {"notice_version": req["notice_version"], "consented": True, "notice_shown": True})
    nonce = call(client, "POST", f"/verification-sessions/{sid}/capture-nonce", {})
    body: dict[str, Any] = {"nonce": nonce["nonce"], "captured_at": datetime.now(UTC).isoformat(), "image_base64": doc_b64, "selfie_base64": selfie_b64}
    challenge = nonce.get("challenge")
    if challenge:
        out(f"head-turn challenge, in this order, then look straight: {' then '.join(challenge)}")
        folder = frames_dir or Path(ask("folder with the frames you recorded while doing exactly that: ").strip())
        body["liveness_frames"] = frames_from(folder, fps)
    elif frames_dir:
        body["liveness_frames"] = frames_from(frames_dir, fps)
    if req.get("name") == "person":
        if not name:
            raise Stop(3, "this application asks the person's name: pass --name exactly as it is written on the document")
        body["name"] = name
    reply = call(client, "POST", f"/verification-sessions/{sid}/capture", body)
    if reply.get("retry"):
        out(f"the photographs were not accepted: {reply.get('reason')} ({reply.get('attempts_left')} tries left)")
    deadline = time.monotonic() + wait
    while True:
        decision = call(client, "GET", f"/verification-sessions/{sid}/decision")
        outcome = str(decision.get("outcome") or "").lower()
        if outcome in FINAL:
            summary = {k: decision.get(k) for k in ("outcome", "assurance", "checks", "reason_codes", "decision_version")}
            out(json.dumps(summary, indent=2))
            return summary
        if time.monotonic() >= deadline:
            raise Stop(4, f"no decision within {wait} seconds (session {sid})")
        sleep(2)


def client_from_env(base_url: str | None) -> VerifyClient:
    base = base_url or os.environ.get("ZID_VERIFY_BASE_URL")
    cid = os.environ.get("ZID_VERIFY_CLIENT_ID")
    if not base or not cid:
        raise Stop(3, "set ZID_VERIFY_BASE_URL (or --base-url) and ZID_VERIFY_CLIENT_ID")
    key_file = os.environ.get("ZID_VERIFY_PRIVATE_KEY_FILE")
    secret = os.environ.get("ZID_VERIFY_CLIENT_SECRET")
    if bool(key_file) == bool(secret):
        raise Stop(3, "set exactly one of ZID_VERIFY_CLIENT_SECRET or ZID_VERIFY_PRIVATE_KEY_FILE")
    if key_file:
        return VerifyClient(base, client_id=cid, private_key_pem=Path(key_file).read_bytes(), key_id=os.environ.get("ZID_VERIFY_KEY_ID"))
    return VerifyClient(base, client_id=cid, client_secret=secret)


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--document", type=Path, required=True)
    ap.add_argument("--selfie", type=Path, required=True)
    ap.add_argument("--country", required=True)
    ap.add_argument("--purpose", required=True)
    ap.add_argument("--consent", action="store_true", help="I am the person in these photographs and I agree to the notice")
    ap.add_argument("--name")
    ap.add_argument("--frames-dir", type=Path)
    ap.add_argument("--fps", type=float, default=5.0)
    ap.add_argument("--wait", type=int, default=60)
    ap.add_argument("--base-url")
    a = ap.parse_args()
    try:
        run(
            client_from_env(a.base_url),
            document=a.document,
            selfie=a.selfie,
            country=a.country.upper(),
            purpose=a.purpose,
            consent=a.consent,
            name=a.name,
            frames_dir=a.frames_dir,
            fps=a.fps,
            wait=a.wait,
        )
    except Stop as e:
        print(e.message, file=sys.stderr)
        return e.code
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
