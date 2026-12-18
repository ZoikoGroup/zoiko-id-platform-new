"""How well does the edited-document check do on YOUR photographs? (CR-196) Run this before setting ZID_VERIFY_DOC_INTEGRITY=enforce, and before switching the pixel findings on.

    docker compose --profile ocr up -d --build ocr
    python tools/scripts/measure_document_integrity.py path/to/genuine path/to/edited

`genuine` holds photographs of real, untouched documents; `edited` holds photographs that were altered. JPEG and PNG, any depth of folders. It sends each file to the photo service (default
http://127.0.0.1:8090, change with --url) and applies the platform's own rules, twice: as shipped, and with the pixel findings switched on. It compares no names, so QR and machine-readable
name findings are not part of the figures. Standard library only; prints file names and finding codes, and keeps nothing.
"""

from __future__ import annotations

import argparse
import base64
import importlib.util
import json
import sys
import types
import urllib.error
import urllib.request
from collections import Counter
from pathlib import Path

DOMAIN = Path(__file__).resolve().parents[2] / "backend/app/src/zid_platform/modules/verification/domain"


def rules() -> types.ModuleType:
    """The platform's rules module, loaded from its file so that the backend's dependencies are not needed."""
    parent = "zid_platform.modules.verification.domain"
    parts = parent.split(".")
    for i in range(1, len(parts) + 1):
        sys.modules.setdefault(".".join(parts[:i]), types.ModuleType(".".join(parts[:i])))
    loaded = None
    for name in ("document_details", "document_integrity"):
        spec = importlib.util.spec_from_file_location(f"{parent}.{name}", DOMAIN / f"{name}.py")
        assert spec is not None and spec.loader is not None
        loaded = importlib.util.module_from_spec(spec)
        sys.modules[spec.name] = loaded
        setattr(sys.modules[parent], name, loaded)
        spec.loader.exec_module(loaded)
    assert loaded is not None
    return loaded


def measure(url: str, path: Path) -> dict | str:
    body = json.dumps({"image_base64": base64.b64encode(path.read_bytes()).decode()}).encode()
    request = urllib.request.Request(f"{url}/integrity", data=body, headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(request, timeout=120) as answer:
            return json.loads(answer.read())
    except urllib.error.HTTPError as e:
        return f"refused ({e.code})"


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("genuine", type=Path)
    ap.add_argument("edited", type=Path)
    ap.add_argument("--url", default="http://127.0.0.1:8090")
    args = ap.parse_args()
    if not args.url.startswith(("http://", "https://")):
        ap.error("--url must be an http or https address")
    di = rules()

    results: dict[str, list] = {}
    for label, folder in (("genuine", args.genuine), ("edited", args.edited)):
        files = sorted(p for p in folder.rglob("*") if p.suffix.lower() in {".jpg", ".jpeg", ".png"})
        if not files:
            ap.error(f"no .jpg or .png files in {folder}")
        results[label] = []
        for path in files:
            answer = measure(args.url, path)
            parsed = di.parse_measurements(answer) if isinstance(answer, dict) else None
            if parsed is None:
                print(f"  skipped {path.name}: {answer}")
            else:
                results[label].append((path.name, parsed))

    for pixels in (False, True):
        print(f"\n=== pixel findings {'ON' if pixels else 'off (as shipped)'} ===")
        for label, wording in (("edited", "caught"), ("genuine", "false alarms")):
            reports = [(n, di.assess(m, name=None, pixels=pixels)) for n, m in results[label]]
            flagged = [(n, r) for n, r in reports if r.verdict != di.Verdict.CLEAN]
            total = len(reports)
            share = f"{100 * len(flagged) / total:.1f}%" if total else "n/a"
            refused = sum(r.verdict == di.Verdict.EDITED for _, r in flagged)
            print(f"{label:8} {total:4} files   {wording}: {len(flagged)} ({share}), of which refused outright: {refused}")
            for code, n in Counter(f for _, r in flagged for f in r.findings).most_common():
                print(f"           {n:4}  {code}")
            missed_or_wrong = [n for n, r in reports if (r.verdict == di.Verdict.CLEAN) == (label == "edited")]
            for name in missed_or_wrong[:15]:
                print(f"           {'missed' if label == 'edited' else 'flagged'}: {name}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
