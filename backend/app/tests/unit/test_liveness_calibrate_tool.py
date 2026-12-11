"""The liveness measurement command reads a folder of recorded attempts, asks the face service for landmarks, and reports (CR-185 follow-up).

The face service here is a stand-in that reads a number out of each "frame" and returns landmarks for it, and the recordings are made-up fixtures tagged LIVE only so the counting treats them as evidence
inside the test. This proves the folder reading, the counting and the exit codes; it measures nothing about real people.
"""

from __future__ import annotations

import base64
import importlib.util
import json
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[4]


def tool():
    spec = importlib.util.spec_from_file_location(
        "liveness_calibrate", REPO / "tools" / "scripts" / "liveness_calibrate.py"
    )
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


class Stand_in(BaseHTTPRequestHandler):
    def do_POST(self) -> None:
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        out = []
        for b in body["frames"]:
            offset = json.loads(base64.b64decode(b))["o"]
            out.append(
                {
                    "faces": 1,
                    "landmarks": [[-0.5, 0], [0.5, 0], [offset, 0.5], [-0.3, 1], [0.3, 1]],
                    "similarity": 0.8,
                }
            )
        raw = json.dumps({"frames": out}).encode()
        self.send_response(200)
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def log_message(self, *a: object) -> None:  # silence
        pass


@pytest.fixture()
def face_url():
    server = HTTPServer(("127.0.0.1", 0), Stand_in)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield f"http://127.0.0.1:{server.server_address[1]}"
    server.shutdown()


def write_attempt(folder: Path, size: float, *, source: str = "LIVE", person: str = "p1") -> None:
    folder.mkdir(parents=True)
    offsets = [
        0,
        0,
        0,
        size,
        size,
        size,
        0,
        0,
        -size,
        -size,
        -size,
        0,
        0,
        size,
        size,
        size,
        0,
        0,
        0,
    ]
    for i, o in enumerate(offsets):
        (folder / f"frame_{i:02d}.jpg").write_text(json.dumps({"o": o}))
    (folder / "meta.json").write_text(
        json.dumps(
            {
                "asked": ["left", "right", "left"],
                "source": source,
                "person": person,
                "device_model": "Pixel",
                "fps": 5,
            }
        )
    )


def build(root: Path, genuine: int, attacks: int) -> None:
    for i in range(genuine):
        write_attempt(root / "genuine" / f"g{i}", 0.4, person=f"p{i % 6}")
    for i in range(attacks):
        write_attempt(root / "attack" / "PRINT_PHOTO" / f"a{i}", 0.0, person=f"p{i % 6}")


def test_it_reports_and_exits_zero_when_numbers_meet_the_target(
    tmp_path: Path, face_url: str, capsys, monkeypatch
) -> None:
    build(tmp_path, genuine=35, attacks=70)
    t = tool()
    monkeypatch.setattr(
        "sys.argv", ["x", str(tmp_path), "--max-far", "0.05", "--face-url", face_url]
    )
    assert t.main() == 0
    report = json.loads(capsys.readouterr().out)
    assert report["recordings_counted"] == 105 and report["recordings_synthetic_not_counted"] == 0
    assert report["recommendation"]["attacks"]["accepted"] == 0
    assert report["recommendation"]["genuine"]["sent_to_retake_rate"] == 0.0
    assert "certification" in report["note"]


def test_it_exits_two_and_says_why_when_there_are_too_few_recordings(
    tmp_path: Path, face_url: str, capsys, monkeypatch
) -> None:
    build(tmp_path, genuine=3, attacks=3)
    monkeypatch.setattr(
        "sys.argv", ["x", str(tmp_path), "--max-far", "0.05", "--face-url", face_url]
    )
    assert tool().main() == 2
    assert json.loads(capsys.readouterr().out)["recommendation"] == {
        "none": "TOO_FEW_GENUINE_RECORDINGS"
    }


def test_synthetic_recordings_are_read_but_not_counted(
    tmp_path: Path, face_url: str, capsys, monkeypatch
) -> None:
    write_attempt(tmp_path / "genuine" / "s1", 0.4, source="SYNTHETIC")
    monkeypatch.setattr(
        "sys.argv", ["x", str(tmp_path), "--max-far", "0.05", "--face-url", face_url]
    )
    tool().main()
    report = json.loads(capsys.readouterr().out)
    assert (
        report["recordings_read"] == 1
        and report["recordings_counted"] == 0
        and report["recordings_synthetic_not_counted"] == 1
    )


def test_a_bad_folder_or_an_unreachable_service_exits_three(
    tmp_path: Path, face_url: str, monkeypatch, capsys
) -> None:
    monkeypatch.setattr(
        "sys.argv", ["x", str(tmp_path), "--max-far", "0.05", "--face-url", face_url]
    )
    assert tool().main() == 3  # nothing in it
    build(tmp_path, genuine=1, attacks=0)
    monkeypatch.setattr(
        "sys.argv", ["x", str(tmp_path), "--max-far", "0.05", "--face-url", "http://127.0.0.1:9"]
    )
    assert tool().main() == 3
    assert "did not answer" in capsys.readouterr().err


def test_the_accepted_error_rate_has_no_default(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setattr("sys.argv", ["x", str(tmp_path)])
    with pytest.raises(SystemExit):
        tool().main()
