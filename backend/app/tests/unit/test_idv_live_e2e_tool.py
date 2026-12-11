"""The real-photo end-to-end runner: consent is never assumed, the flow order is right, nothing sensitive is printed."""

from __future__ import annotations

import importlib.util
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[4]
spec = importlib.util.spec_from_file_location(
    "idv_live_e2e", ROOT / "tools" / "scripts" / "idv_live_e2e.py"
)
assert spec and spec.loader
tool = importlib.util.module_from_spec(spec)
sys.modules["idv_live_e2e"] = tool
spec.loader.exec_module(tool)


class Fake:
    def __init__(self, *, challenge=None, decisions=None, name_scope="company") -> None:
        self.calls: list[tuple[str, str, dict | None]] = []
        self.challenge = challenge
        self.decisions = list(
            decisions
            or [
                {
                    "outcome": "verified",
                    "assurance": "high",
                    "checks": {"face": "pass"},
                    "reason_codes": [],
                    "decision_version": 1,
                }
            ]
        )
        self.name_scope = name_scope

    def _call(self, method, path, body=None, *, idempotency_key=None, query=None):
        self.calls.append((method, path, body))
        if path == "/verification-sessions":
            return {"session_id": "s1"}
        if path.endswith("/capture-requirements"):
            return {
                "notice": ["We read your photo."],
                "notice_version": "v1",
                "name": self.name_scope,
            }
        if path.endswith("/capture-nonce"):
            out = {"nonce": "N-SECRET", "attempts_left": 3}
            if self.challenge:
                out["challenge"] = self.challenge
            return out
        if path.endswith("/decision"):
            return self.decisions.pop(0) if len(self.decisions) > 1 else self.decisions[0]
        return {}


@pytest.fixture
def photos(tmp_path):
    d = tmp_path / "doc.jpg"
    s = tmp_path / "me.jpg"
    d.write_bytes(b"doc-bytes")
    s.write_bytes(b"selfie-bytes")
    return d, s


def go(fake, photos, lines, **kw):
    d, s = photos
    args = {
        "document": d,
        "selfie": s,
        "country": "GB",
        "purpose": "KYC",
        "consent": True,
        "name": None,
        "frames_dir": None,
        "fps": 5.0,
        "wait": 5,
        "out": lines.append,
        "ask": lambda _p: "",
        "sleep": lambda _s: None,
    }
    args.update(kw)
    return tool.run(fake, **args)


def test_no_consent_cancels_and_sends_nothing(photos):
    fake, lines = Fake(), []
    with pytest.raises(tool.Stop) as e:
        go(fake, photos, lines, consent=False)
    assert e.value.code == 2
    paths = [p for _, p, _ in fake.calls]
    assert not any(p.endswith(("/capture-consent", "/capture-nonce", "/capture")) for p in paths)
    assert any(p.endswith(":cancel") for p in paths)


def test_full_flow_order_and_no_secrets_printed(photos):
    fake, lines = Fake(), []
    result = go(fake, photos, lines)
    assert result["outcome"] == "verified"
    paths = [p for _, p, _ in fake.calls]
    order = [
        next(i for i, p in enumerate(paths) if p.endswith(s))
        for s in ("/capture-consent", "/capture-nonce", "/capture")
    ]
    assert order == sorted(order)
    capture = next(b for _, p, b in fake.calls if p.endswith("/capture"))
    assert capture["nonce"] == "N-SECRET" and capture["image_base64"] and capture["selfie_base64"]
    text = "\n".join(lines)
    assert "N-SECRET" not in text and capture["image_base64"] not in text


def test_challenge_requires_frames_and_sends_them(photos, tmp_path):
    frames = tmp_path / "f"
    frames.mkdir()
    for i in range(3):
        (frames / f"{i}.jpg").write_bytes(b"x%d" % i)
    fake, lines = Fake(challenge=["left", "right"]), []
    go(fake, photos, lines, ask=lambda _p: str(frames))
    body = next(b for _, p, b in fake.calls if p.endswith("/capture"))
    assert [f["t_ms"] for f in body["liveness_frames"]] == [0, 200, 400]
    assert any("left then right" in line for line in lines)


def test_empty_frames_folder_is_refused(photos, tmp_path):
    empty = tmp_path / "e"
    empty.mkdir()
    with pytest.raises(tool.Stop) as e:
        go(Fake(challenge=["left"]), photos, [], ask=lambda _p: str(empty))
    assert e.value.code == 3


def test_person_name_scope_needs_name(photos):
    with pytest.raises(tool.Stop) as e:
        go(Fake(name_scope="person"), photos, [])
    assert e.value.code == 3
    fake = Fake(name_scope="person")
    go(fake, photos, [], name="Ada")
    assert next(b for _, p, b in fake.calls if p.endswith("/capture"))["name"] == "Ada"


def test_waits_for_final_decision_then_times_out(photos):
    pending = [{"outcome": "pending"}, {"outcome": "pending"}, {"outcome": "verified"}]
    assert go(Fake(decisions=pending), photos, [])["outcome"] == "verified"
    with pytest.raises(tool.Stop) as e:
        go(Fake(decisions=[{"outcome": "pending"}]), photos, [], wait=0)
    assert e.value.code == 4


def test_platform_refusal_is_exit_3(photos):
    class Refuse(Fake):
        def _call(self, *a, **k):
            raise tool.VerifyError("AUTH_SCOPE_DENIED", 403, "no")

    with pytest.raises(tool.Stop) as e:
        go(Refuse(), photos, [])
    assert e.value.code == 3
