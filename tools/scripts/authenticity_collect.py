"""Run a document-authenticity detector over labelled specimens and forgeries and write the results file `authenticity_eval.py` reads (T24, T25; CR-125).

    python tools/scripts/authenticity_collect.py MANIFEST.csv --check TEMPLATE --detector "python my_detector.py" --out RESULTS_DIR/template.json

The platform produces NO document-genuineness check today (`idv_image.PRODUCED`), so there is nothing here to measure until one exists. This command is the step in front of the gate: it takes ANY detector, a
supplier's tool or an in-house one, and turns its answers on a labelled set into the counted results the gate needs. It detects nothing itself.

MANIFEST.csv has one row per image, with a header:

    path,document_type,genuine,attack_kind,source,device_model
    specimens/gb-passport-01.jpg,GB-PASSPORT,true,,SPECIMEN,Pixel 8
    attacks/gb-passport-print-01.jpg,GB-PASSPORT,false,PRINT_COPY,LIVE,Pixel 8

    genuine       true for a real document, false for a forgery or a copy
    attack_kind   empty for a genuine document; else PRINT_COPY, SCREEN_REPLAY, TEXT_EDIT, PHOTO_SUBSTITUTION or TEMPLATE_FORGERY
    source        SPECIMEN (a real specimen, e.g. from the issuer) or LIVE (a real capture). SYNTHETIC is allowed but never counts as evidence.
    path          relative to the manifest

The detector is run as `DETECTOR <image path>` (no shell) and must print PASS, FAIL or INCONCLUSIVE as the first word of its output; any other output, a non-zero exit or a timeout is recorded as
INCONCLUSIVE, never as PASS. Nothing is sent anywhere by this command and no image is copied.

The exit code is 0 when the results file was written, 3 on a bad manifest. Whether the results are good enough is decided by `authenticity_eval.py` against the policy the security and QA owners record."""

from __future__ import annotations

import argparse
import csv
import json
import shlex
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve()
sys.path.insert(0, str(HERE.parents[2] / "backend" / "app" / "src"))

from zid_platform.modules.verification.domain import authenticity_evaluation as ae  # noqa: E402

VERDICTS = {"PASS", "FAIL", "INCONCLUSIVE"}
COLUMNS = ["path", "document_type", "genuine", "attack_kind", "source", "device_model"]


class BadManifest(Exception):
    pass


def read_manifest(path: Path) -> list[dict[str, str]]:
    try:
        with path.open(encoding="utf8", newline="") as f:
            reader = csv.DictReader(f)
            if reader.fieldnames is None or [c.strip() for c in reader.fieldnames] != COLUMNS:
                raise BadManifest(f"the header must be exactly: {','.join(COLUMNS)}")
            rows = [{k: (v or "").strip() for k, v in row.items()} for row in reader]
    except OSError as e:
        raise BadManifest(str(e)) from e
    if not rows:
        raise BadManifest("the manifest has no rows")
    return rows


def verdict_of(detector: list[str], image: Path, timeout: int) -> str:
    """The detector's word for one image. Anything but a clear PASS, FAIL or INCONCLUSIVE is INCONCLUSIVE: a broken detector must never read as a pass."""
    try:
        done = subprocess.run([*detector, str(image)], capture_output=True, text=True, timeout=timeout, check=False)  # noqa: S603  (no shell; the owner's own detector)
    except (OSError, subprocess.TimeoutExpired):
        return "INCONCLUSIVE"
    if done.returncode != 0:
        return "INCONCLUSIVE"
    words = done.stdout.split()
    word = words[0].upper() if words else ""
    return word if word in VERDICTS else "INCONCLUSIVE"


def collect(manifest: Path, check: str, detector: list[str], timeout: int) -> list[dict[str, object]]:
    if check.upper() not in ae.CHECKS:
        raise BadManifest(f"--check is one of {', '.join(sorted(ae.CHECKS))}")
    out: list[dict[str, object]] = []
    for i, row in enumerate(read_manifest(manifest), 2):
        genuine = row["genuine"].lower()
        if genuine not in {"true", "false"}:
            raise BadManifest(f"row {i}: genuine is true or false")
        image = (manifest.parent / row["path"]).resolve()
        if not image.is_file():
            raise BadManifest(f"row {i}: {row['path']} is not a file")
        item: dict[str, object] = {
            "document_type": row["document_type"],
            "check": check.upper(),
            "genuine": genuine == "true",
            "source": row["source"].upper(),
            "device_model": row["device_model"],
            "verdict": verdict_of(detector, image, timeout),
        }
        if genuine == "false":
            kind = row["attack_kind"].upper()
            if kind not in ae.ATTACK_KINDS:
                raise BadManifest(f"row {i}: attack_kind is one of {', '.join(sorted(ae.ATTACK_KINDS))}")
            item["attack_kind"] = kind
        elif row["attack_kind"]:
            raise BadManifest(f"row {i}: a genuine document has no attack_kind")
        out.append(item)
    try:
        ae.parse_samples(out)  # the same strict check the evaluator applies, so a bad row stops here and not later
    except ae.EvaluationError as e:
        raise BadManifest(str(e)) from e
    return out


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("manifest", type=Path)
    ap.add_argument("--check", required=True, help="TEMPLATE, TAMPER or PHOTO_SUBSTITUTION")
    ap.add_argument("--detector", required=True, help="the command to run for each image; the image path is appended")
    ap.add_argument("--out", type=Path, required=True)
    ap.add_argument("--timeout", type=int, default=60)
    a = ap.parse_args()
    try:
        results = collect(a.manifest, a.check, shlex.split(a.detector), a.timeout)
    except BadManifest as e:
        print(f"Cannot collect: {e}", file=sys.stderr)
        return 3
    a.out.parent.mkdir(parents=True, exist_ok=True)
    a.out.write_text(json.dumps(results, indent=2), encoding="utf8")
    tally: dict[str, int] = {}
    for r in results:
        tally[str(r["verdict"])] = tally.get(str(r["verdict"]), 0) + 1
    print(json.dumps({"written": str(a.out), "samples": len(results), "verdicts": tally}, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
