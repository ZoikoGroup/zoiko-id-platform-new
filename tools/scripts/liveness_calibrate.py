"""Measure the head-turn liveness judge on recorded attempts and say which numbers meet an error rate the owners chose (CR-185 follow-up).

    python tools/scripts/liveness_calibrate.py RECORDINGS --max-far 0.05 [--face-url http://127.0.0.1:8091] [--min-genuine 30] [--min-attack 30] [--top 5]

--max-far is REQUIRED and has no default: the share of impostor attempts the owners accept is a risk decision, not an engineering one.

RECORDINGS holds one folder per recorded attempt, sorted frames inside (the frames the hosted page would have sent: about 12 to 16 stills, oldest first), and a meta.json:

    RECORDINGS/genuine/<attempt>/frame_01.jpg ... meta.json
    RECORDINGS/attack/<KIND>/<attempt>/frame_01.jpg ... meta.json        KIND = PRINT_PHOTO, SCREEN_PHOTO, VIDEO_REPLAY, MASK, OTHER_PERSON, ...

    meta.json  {"asked": ["left", "right", "left"], "source": "LIVE", "person": "p03", "device_model": "Pixel 7", "fps": 5}
               "source" is SPECIMEN or LIVE (real recordings); SYNTHETIC is allowed but never counted. Give "t_ms": [0, 200, ...] instead of "fps" when frames are unevenly spaced.

Each attempt's frames go to the face service's /frames once; only the landmarks, the face count and the similarity come back and are kept in memory. No photograph is written anywhere or leaves
the machine, and the report holds counts and rates only. Use recordings of people who agreed to this.

The exit code is 0 when numbers meet the target with enough recordings, 2 when they do not (the reason is printed), 3 on a bad folder or an unreachable face service.

What the result is: today's judge numbers replaced by measured ones, on THIS set. It is not a presentation-attack certification (that needs an accredited laboratory), and a VIDEO_REPLAY or MASK
attempt that passes at every setting is reported as exactly that: the challenge does not stop them."""

from __future__ import annotations

import argparse
import base64
import dataclasses
import json
import sys
import urllib.error
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve()
sys.path.insert(0, str(HERE.parents[2] / "backend" / "app" / "src"))

from zid_platform.modules.verification.domain import liveness_calibration as cal  # noqa: E402
from zid_platform.modules.verification.domain import liveness_challenge as lc  # noqa: E402

EXT = {".jpg", ".jpeg", ".png"}


class BadFolder(Exception):
    pass


def read_frames(url: str, pictures: list[bytes]) -> list[dict[str, object]]:
    body = json.dumps({"frames": [base64.b64encode(p).decode() for p in pictures]}).encode()
    req = urllib.request.Request(f"{url}/frames", data=body, headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=120) as r:  # noqa: S310  (the owner's own face service)
            data = json.load(r)
    except (urllib.error.URLError, TimeoutError) as e:
        raise BadFolder(f"the face service did not answer: {e}") from e
    got = data.get("frames")
    if not isinstance(got, list) or len(got) != len(pictures):
        raise BadFolder("the face service returned a different number of frames than it was sent")
    return got


def attempt_dirs(root: Path) -> list[tuple[Path, bool, str | None]]:
    """(folder, is genuine, attack kind) for every attempt folder: those holding a meta.json."""
    out: list[tuple[Path, bool, str | None]] = []
    genuine = root / "genuine"
    attack = root / "attack"
    if genuine.is_dir():
        out += [(d, True, None) for d in sorted(genuine.iterdir()) if (d / "meta.json").is_file()]
    if attack.is_dir():
        for kind in sorted(p for p in attack.iterdir() if p.is_dir()):
            out += [(d, False, kind.name) for d in sorted(kind.iterdir()) if (d / "meta.json").is_file()]
    return out


def load(root: Path, url: str) -> list[cal.Recording]:
    found = attempt_dirs(root)
    if not found:
        raise BadFolder("no attempt folders found: expect genuine/<attempt>/ and attack/<KIND>/<attempt>/, each with a meta.json")
    recordings: list[cal.Recording] = []
    for folder, genuine, kind in found:
        try:
            meta = json.loads((folder / "meta.json").read_text(encoding="utf8"))
        except (OSError, ValueError) as e:
            raise BadFolder(f"{folder.name}/meta.json: {e}") from e
        files = sorted(f for f in folder.iterdir() if f.suffix.lower() in EXT)
        if not files:
            raise BadFolder(f"{folder.name}: no frames")
        stamps = meta.get("t_ms")
        if stamps is None:
            fps = float(meta.get("fps") or 0)
            if fps <= 0:
                raise BadFolder(f"{folder.name}/meta.json needs fps or t_ms")
            stamps = [round(i * 1000 / fps) for i in range(len(files))]
        if len(stamps) != len(files):
            raise BadFolder(f"{folder.name}: t_ms has {len(stamps)} entries for {len(files)} frames")
        reads = read_frames(url, [f.read_bytes() for f in files])
        frames = tuple(
            lc.FrameRead(
                int(t),
                int(g.get("faces", 0)),
                tuple((float(x), float(y)) for x, y in g["landmarks"]) if g.get("landmarks") else None,  # type: ignore[union-attr]
                float(g["similarity"]) if g.get("similarity") is not None else None,  # type: ignore[arg-type]
            )
            for t, g in zip(stamps, reads, strict=True)
        )
        recordings.append(
            cal.Recording(
                folder.name,
                genuine,
                kind,
                tuple(meta.get("asked") or ()),
                frames,
                str(meta.get("source", "")).upper(),
                meta.get("person"),
                meta.get("device_model"),
            )
        )
    return recordings


def describe(m: cal.Measurement) -> dict[str, object]:
    return {
        "genuine": {"tried": m.genuine_total, "passed": m.genuine_passed, "sent_to_retake_rate": round(m.frr, 4), "failure_reasons": m.genuine_failure_reasons},
        "attacks": {
            "tried": m.attack_total,
            "accepted": m.attack_accepted,
            "accept_rate": round(m.far, 4),
            "accept_rate_upper_95": round(m.far_upper, 4),
            "by_kind": {k: {"tried": t, "accepted": a, "accept_rate_upper_95": round(cal.upper_bound(a, t), 4)} for k, (t, a) in sorted(m.attack_by_kind.items())},
        },
    }


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("folder", type=Path)
    ap.add_argument("--max-far", type=float, required=True, help="the impostor accept rate the owners will accept, for example 0.05")
    ap.add_argument("--face-url", default="http://127.0.0.1:8091")
    ap.add_argument("--min-genuine", type=int, default=cal.DEFAULT_MIN_GENUINE)
    ap.add_argument("--min-attack", type=int, default=cal.DEFAULT_MIN_ATTACK)
    ap.add_argument("--top", type=int, default=5, help="how many next-best candidates to list")
    a = ap.parse_args()
    try:
        recordings = cal.check(load(a.folder, a.face_url))
        evidence = cal.counted(recordings)
        rows = cal.sweep(recordings)
        out = cal.recommend(rows, recordings, max_far=a.max_far, min_genuine=a.min_genuine, min_attack=a.min_attack)
    except BadFolder as e:
        print(f"Cannot read this set: {e}", file=sys.stderr)
        return 3
    except cal.CalibrationError as e:
        print(f"Cannot measure this set: {e.code}", file=sys.stderr)
        return 3
    now = cal.measure(evidence, lc.Thresholds())
    ranked = sorted((r for r in rows if r.measurement.worst_kind_far_upper <= a.max_far), key=lambda r: (r.measurement.frr, r.measurement.far_upper))[: a.top]
    report = {
        "recordings_read": len(recordings),
        "recordings_counted": len(evidence),
        "recordings_synthetic_not_counted": len(recordings) - len(evidence),
        "people": out.people,
        "devices": out.devices,
        "target_max_accept_rate": a.max_far,
        "today": {"thresholds": dataclasses.asdict(lc.Thresholds()), **describe(now)},
        "recommendation": (
            {"thresholds": dataclasses.asdict(out.thresholds), **describe(out.measurement)} if out.ok and out.thresholds and out.measurement else {"none": out.reason}
        ),
        "next_best": [{"thresholds": dataclasses.asdict(r.thresholds), "sent_to_retake_rate": round(r.measurement.frr, 4), "accept_rate_upper_95": round(r.measurement.far_upper, 4)} for r in ranked],
        "note": "Measured on this set only. Not a presentation-attack certification. A replay or mask that passes at every setting is not stopped by this challenge.",
    }
    print(json.dumps(report, indent=2))
    return 0 if out.ok else 2


if __name__ == "__main__":
    raise SystemExit(main())
