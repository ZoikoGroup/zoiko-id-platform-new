"""`authenticity_collect.py` turns a detector's answers on a labelled set into the results file the gate reads (T24, T25; CR-125).

The detectors here are two-line stand-ins that look at a file name. They prove the manifest handling, that a broken detector is never a pass, and that the output feeds the evaluator; they measure nothing about
real documents.
"""

from __future__ import annotations

import importlib.util
import json
import sys
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[4]
HEADER = "path,document_type,genuine,attack_kind,source,device_model\n"


def load(name: str):
    spec = importlib.util.spec_from_file_location(name, REPO / "tools" / "scripts" / f"{name}.py")
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


@pytest.fixture()
def detector(tmp_path: Path) -> str:
    script = tmp_path / "det.py"
    script.write_text(
        "import sys\nname = sys.argv[1]\nprint('FAIL' if 'forged' in name else 'INCONCLUSIVE' if 'blurry' in name else 'PASS', 'extra words')\n"
    )
    return f'"{sys.executable}" "{script}"'


def manifest(tmp_path: Path, rows: list[tuple[str, str, str, str, str]]) -> Path:
    lines = HEADER
    for name, genuine, kind, source, device in rows:
        (tmp_path / name).write_bytes(b"x")
        lines += f"{name},GB-PASSPORT,{genuine},{kind},{source},{device}\n"
    path = tmp_path / "manifest.csv"
    path.write_text(lines)
    return path


def test_a_labelled_set_becomes_the_results_file_the_evaluator_reads(
    tmp_path: Path, detector: str
) -> None:
    import shlex

    t = load("authenticity_collect")
    m = manifest(
        tmp_path,
        [
            ("real1.jpg", "true", "", "SPECIMEN", "Pixel 8"),
            ("blurry.jpg", "true", "", "LIVE", "Pixel 8"),
            ("forged1.jpg", "false", "PRINT_COPY", "LIVE", "Pixel 8"),
            ("sneaky.jpg", "false", "TEXT_EDIT", "LIVE", "iPhone 14"),
        ],
    )
    results = t.collect(m, "template", shlex.split(detector), 30)
    assert [r["verdict"] for r in results] == ["PASS", "INCONCLUSIVE", "FAIL", "PASS"]
    assert results[2]["attack_kind"] == "PRINT_COPY" and "attack_kind" not in results[0]
    assert results[0]["check"] == "TEMPLATE"
    ev = load("authenticity_eval")
    out = tmp_path / "r"
    out.mkdir()
    (out / "template.json").write_text(json.dumps(results))
    report, code = ev.run(out, None, [])
    assert (
        code == 2 and report["samples"] == 4
    )  # no policy is recorded, so the gate does not pass: exactly as shipped


def test_a_broken_or_missing_detector_is_inconclusive_never_a_pass(tmp_path: Path) -> None:
    t = load("authenticity_collect")
    image = tmp_path / "a.jpg"
    image.write_bytes(b"x")
    assert t.verdict_of(["definitely-not-a-command-xyz"], image, 5) == "INCONCLUSIVE"
    assert (
        t.verdict_of([sys.executable, "-c", "import sys; sys.exit(3)"], image, 5) == "INCONCLUSIVE"
    )
    assert (
        t.verdict_of([sys.executable, "-c", "print('PASSED')"], image, 5) == "INCONCLUSIVE"
    )  # a word that merely starts like PASS
    assert t.verdict_of([sys.executable, "-c", "pass"], image, 5) == "INCONCLUSIVE"  # says nothing


def test_a_bad_manifest_stops_the_run(tmp_path: Path, monkeypatch, capsys) -> None:
    t = load("authenticity_collect")
    bad = tmp_path / "m.csv"
    bad.write_text("path,document_type\na.jpg,GB-PASSPORT\n")
    monkeypatch.setattr(
        "sys.argv",
        [
            "x",
            str(bad),
            "--check",
            "TEMPLATE",
            "--detector",
            "echo",
            "--out",
            str(tmp_path / "o.json"),
        ],
    )
    assert t.main() == 3 and "header must be exactly" in capsys.readouterr().err
    good = manifest(tmp_path, [("a.jpg", "maybe", "", "LIVE", "Pixel 8")])
    monkeypatch.setattr(
        "sys.argv",
        [
            "x",
            str(good),
            "--check",
            "TEMPLATE",
            "--detector",
            "echo",
            "--out",
            str(tmp_path / "o.json"),
        ],
    )
    assert t.main() == 3 and "genuine is true or false" in capsys.readouterr().err
    monkeypatch.setattr(
        "sys.argv",
        [
            "x",
            str(good),
            "--check",
            "NOT_A_CHECK",
            "--detector",
            "echo",
            "--out",
            str(tmp_path / "o.json"),
        ],
    )
    assert t.main() == 3


def test_an_unknown_attack_kind_or_a_labelled_genuine_document_stops_the_run(
    tmp_path: Path, monkeypatch, capsys
) -> None:
    t = load("authenticity_collect")
    out = tmp_path / "o.json"
    detector = f'"{sys.executable}" -c "print(1)"'
    for rows, message in (
        ([("f.jpg", "false", "WITCHCRAFT", "LIVE", "Pixel 8")], "attack_kind is one of"),
        (
            [("g.jpg", "true", "PRINT_COPY", "LIVE", "Pixel 8")],
            "a genuine document has no attack_kind",
        ),
    ):
        m = manifest(tmp_path, rows)
        monkeypatch.setattr(
            "sys.argv",
            ["x", str(m), "--check", "TEMPLATE", "--detector", detector, "--out", str(out)],
        )
        assert t.main() == 3 and message in capsys.readouterr().err
        assert not out.exists()  # nothing is written for a bad manifest
