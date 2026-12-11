"""`face_calibrate.py --route` pairs each person's document photograph with live selfies, the pairing the route makes (CR-130 follow-up).

The face service is a stand-in that reads a person's name out of each "photograph" and scores 0.8 for the same name, 0.1 otherwise. This proves the folder layout, the pairing and the report label;
it measures nothing about real faces.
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
        "face_calibrate", REPO / "tools" / "scripts" / "face_calibrate.py"
    )
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


class StandIn(BaseHTTPRequestHandler):
    def do_POST(self) -> None:
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        a = base64.b64decode(body["probe_base64"]).decode()
        b = base64.b64decode(body["reference_base64"]).decode()
        raw = json.dumps({"cosine": 0.8 if a == b else 0.1}).encode()
        self.send_response(200)
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def log_message(self, *a: object) -> None:
        pass


@pytest.fixture()
def face_url():
    server = HTTPServer(("127.0.0.1", 0), StandIn)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield f"http://127.0.0.1:{server.server_address[1]}"
    server.shutdown()


def people(root: Path, names: list[str], selfies: int = 2) -> None:
    for n in names:
        d = root / n
        d.mkdir()
        (d / "document.jpg").write_text(n)
        for i in range(selfies):
            (d / f"selfie{i}.jpg").write_text(n)


def test_route_mode_labels_the_population_and_pairs_document_with_selfie(
    tmp_path: Path, face_url: str, capsys, monkeypatch
) -> None:
    people(tmp_path, ["ann", "bob", "cy", "di"])
    monkeypatch.setattr("sys.argv", ["x", str(tmp_path), "--route", "--face-url", face_url])
    assert tool().main() == 0
    out = json.loads(capsys.readouterr().out)
    assert out["population"] == "document_to_selfie"
    assert (
        out["same_pairs"] == 8 and out["different_pairs"] == 12
    )  # 4 people x 2 selfies; every ordered pair of two people once
    assert out["separable"] is True


def test_default_mode_is_still_face_to_face(
    tmp_path: Path, face_url: str, capsys, monkeypatch
) -> None:
    people(tmp_path, ["ann", "bob", "cy"])
    monkeypatch.setattr("sys.argv", ["x", str(tmp_path), "--face-url", face_url])
    assert tool().main() == 0
    assert json.loads(capsys.readouterr().out)["population"] == "face_to_face"


def test_people_without_both_a_document_and_a_selfie_are_left_out(tmp_path: Path) -> None:
    people(tmp_path, ["ann"])
    (tmp_path / "solo").mkdir()
    (tmp_path / "solo" / "document.jpg").write_text("solo")
    docs, selfies = tool().route_photos(tmp_path)
    assert list(docs) == ["ann"] and list(selfies) == ["ann"]
