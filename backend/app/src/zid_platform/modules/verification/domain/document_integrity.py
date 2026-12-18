"""Does a document photograph look edited? (CR-196; docs/specs/change-requests/CR-196-edited-document-detection.md). Pure rules: measurements in, a verdict out.

Three answers, and the difference between the last two is the point:
- CLEAN       nothing that ran found anything. This is NOT "the document is genuine": a careful forgery leaves none of these traces.
- SUSPICIOUS  something a person should look at. Every one of these has an innocent cause (a photograph cropped in an editor, a card with repeated printing), so it never refuses anybody.
- EDITED      the file says of itself that a generator made it or that Photoshop or Canva saved it, or a QR code the issuer signed names somebody else than the document does. Only these stop a capture.

The pixel measurements (error levels, copied areas, screen pattern) have thresholds nobody has measured on a real population yet. They are always reported, and count towards SUSPICIOUS only when
`pixels` is on; `tools/scripts/measure_document_integrity.py` is how to earn that.
"""

from __future__ import annotations

import math
import zlib
from collections.abc import Collection, Iterable, Mapping
from dataclasses import dataclass
from difflib import SequenceMatcher
from enum import StrEnum
from typing import Any

from zid_platform.modules.verification.domain.document_details import fold


class Verdict(StrEnum):
    CLEAN = "CLEAN"
    SUSPICIOUS = "SUSPICIOUS"
    EDITED = "EDITED"


# findings
AI_GENERATED = "AI_GENERATED_FILE"
QR_NAME_DIFFERS = "SIGNED_QR_NAMES_SOMEBODY_ELSE"
QR_UNVERIFIED_NAME_DIFFERS = "QR_NAME_DIFFERS_SIGNATURE_NOT_CHECKED"
QR_SIGNATURE_FAILED = "QR_SIGNATURE_DID_NOT_VERIFY"
DESIGN_EDITOR = "SAVED_BY_PHOTOSHOP_OR_CANVA"
EDITOR_SOFTWARE = "SAVED_BY_AN_IMAGE_EDITOR"
MRZ_NAME_DIFFERS = "MACHINE_READABLE_NAME_DIFFERS"
ELA = "AREA_COMPRESSED_DIFFERENTLY"
COPY_MOVE = "AREA_APPEARS_COPIED"
SCREEN = "LOOKS_PHOTOGRAPHED_FROM_A_SCREEN"
UNAVAILABLE = "INTEGRITY_CHECK_UNAVAILABLE"

HARD = frozenset({AI_GENERATED, DESIGN_EDITOR, QR_NAME_DIFFERS})
PIXEL = frozenset({ELA, COPY_MOVE, SCREEN})

# Programs a document photograph has no reason to have been through: a phone's own crop writes neither name. Lightroom calls itself "Adobe Photoshop Lightroom" and is not one of them.
DESIGN_EDITORS = ("photoshop", "canva")

# Lower-case fragments of the names image editors write into a file. A phone's own camera software is deliberately not here.
EDITORS = (
    "photoshop", "lightroom", "gimp", "canva", "picsart", "photopea", "pixelmator", "affinity photo", "paint.net", "snapseed", "pixlr",
    "fotor", "befunky", "polarr", "meitu", "inshot", "photoscape", "corel", "paintshop", "figma", "inkscape", "illustrator", "krita", "imagemagick",
)  # fmt: skip


@dataclass(frozen=True, slots=True)
class Thresholds:
    """PROPOSED starting points, not measured against any document population."""

    max_ela_outlier_fraction: float = 0.04
    max_copy_move_matches: int = 40
    max_screen_peak: float = 60.0


DEFAULTS = Thresholds()


@dataclass(frozen=True, slots=True)
class Measurements:
    software: tuple[str, ...]
    ai_markers: tuple[str, ...]
    codes: tuple[str, ...]
    ela_outlier_fraction: float | None
    copy_move_matches: int | None
    screen_peak: float | None


def _number(value: object) -> float | None:
    if value is None:
        return None
    if isinstance(value, bool) or not isinstance(value, int | float) or not math.isfinite(value):
        raise ValueError
    return float(value)


def parse_measurements(raw: Mapping[str, Any]) -> Measurements | None:
    """The sidecar's answer, or None when any part of it is missing or not what it should be: an unreadable answer is never a clean one."""
    try:
        lists = [raw[k] for k in ("software", "ai_markers", "codes")]
        if not all(isinstance(v, list) and all(isinstance(x, str) for x in v) for v in lists):
            return None
        copied = _number(raw["copy_move_matches"])
        return Measurements(
            tuple(lists[0]),
            tuple(lists[1]),
            tuple(lists[2]),
            _number(raw["ela_outlier_fraction"]),
            None if copied is None else int(copied),
            _number(raw["screen_peak"]),
        )
    except (KeyError, ValueError):
        return None


# ------------------------------------------------------------------------------------------------ names


def _words(text: str) -> list[str]:
    letters = "".join(c if c.isalpha() else " " for c in fold(text))
    return [w for w in letters.split() if len(w) >= 2]


def names_agree(expected: str, found: str) -> bool | None:
    """Whether two writings of a name can be the same person's. Generous on purpose (order, spacing, a middle name left out, a letter misread): only a name that shares
    nothing with the other is a disagreement. None when either has no letters to compare."""
    a, b = _words(expected), _words(found)
    if not a or not b:
        return None

    def close(x: str, y: str) -> bool:
        return SequenceMatcher(None, x, y).ratio() >= 0.75

    if close("".join(a), "".join(b)) or close("".join(a), "".join(reversed(b))):
        return True
    short, long_ = (a, b) if len(a) <= len(b) else (b, a)
    hits = sum(any(close(w, o) for o in long_) for w in short)
    return hits * 2 >= len(short)


# ------------------------------------------------------------------------------------------------ the Aadhaar secure QR

AADHAAR_SIGNATURE_BYTES = 256
_MAX_QR_BYTES = 256 * 1024


@dataclass(frozen=True, slots=True)
class AadhaarQr:
    name: str
    signed: bytes
    signature: bytes


def parse_aadhaar_qr(text: str) -> AadhaarQr | None:
    """UIDAI's secure QR: one very long decimal number, which is gzip data, which is fields separated by 0xFF followed by a 2048-bit RSA signature. None for any other code.
    Only the name is taken out of it; nothing else in it is needed."""
    digits = text.strip()
    if len(digits) < 600 or not digits.isascii() or not digits.isdigit():
        return None
    number = int(digits)
    packed = number.to_bytes((number.bit_length() + 7) // 8, "big")
    inflater = zlib.decompressobj(16 + zlib.MAX_WBITS)
    try:
        data = inflater.decompress(packed, _MAX_QR_BYTES)
    except zlib.error:
        return None
    if len(data) <= AADHAAR_SIGNATURE_BYTES or inflater.unconsumed_tail:
        return None
    signed, signature = data[:-AADHAAR_SIGNATURE_BYTES], data[-AADHAAR_SIGNATURE_BYTES:]
    fields = signed.split(b"\xff", 6)
    at = 3 if fields[0][:1] == b"V" else 2  # later versions put their version number first
    if len(fields) <= at + 1:
        return None
    name = fields[at].decode("latin-1").strip()
    if not _words(name):
        return None
    return AadhaarQr(name, signed, signature)


class Signature(StrEnum):
    VALID = "VALID"
    INVALID = "INVALID"
    NOT_CHECKED = "NOT_CHECKED"  # no issuer certificate is configured


# ------------------------------------------------------------------------------------------------ the verdict


@dataclass(frozen=True, slots=True)
class Report:
    verdict: Verdict
    findings: tuple[str, ...]  # what decided the verdict
    observed: tuple[
        str, ...
    ]  # what was seen but does not count yet (pixel findings while they are off)


def _editor_finding(software: str) -> str | None:
    said = software.lower()
    if "lightroom" not in said and any(editor in said for editor in DESIGN_EDITORS):
        return DESIGN_EDITOR
    return EDITOR_SOFTWARE if any(editor in said for editor in EDITORS) else None


def _qr_findings(name: str | None, qr: AadhaarQr, signature: Signature) -> Iterable[str]:
    agrees = names_agree(name, qr.name) if name else None
    if signature is Signature.INVALID:
        # not EDITED: a rotated issuer certificate looks exactly like this
        yield QR_SIGNATURE_FAILED
    if agrees is False:
        yield QR_NAME_DIFFERS if signature is Signature.VALID else QR_UNVERIFIED_NAME_DIFFERS


def assess(
    m: Measurements,
    *,
    name: str | None,
    qrs: Collection[tuple[AadhaarQr, Signature]] = (),
    mrz_name: str | None = None,
    pixels: bool = False,
    t: Thresholds = DEFAULTS,
) -> Report:
    """`name` is the name the document was held to (already found in its printed text), or None when the company turned the name check off. `mrz_name` is the holder's name from
    machine-readable lines whose check digits held, or None."""
    found: list[str] = []
    if m.ai_markers:
        found.append(AI_GENERATED)
    found.extend(f for f in map(_editor_finding, m.software) if f is not None)
    for qr, signature in qrs:
        found.extend(_qr_findings(name, qr, signature))
    if name and mrz_name and names_agree(name, mrz_name) is False:
        found.append(MRZ_NAME_DIFFERS)
    if m.ela_outlier_fraction is not None and m.ela_outlier_fraction > t.max_ela_outlier_fraction:
        found.append(ELA)
    if m.copy_move_matches is not None and m.copy_move_matches > t.max_copy_move_matches:
        found.append(COPY_MOVE)
    if m.screen_peak is not None and m.screen_peak > t.max_screen_peak:
        found.append(SCREEN)
    findings = tuple(dict.fromkeys(f for f in found if pixels or f not in PIXEL))
    observed = tuple(f for f in found if not pixels and f in PIXEL)
    if any(f in HARD for f in findings):
        verdict = Verdict.EDITED
    elif findings:
        verdict = Verdict.SUSPICIOUS
    else:
        verdict = Verdict.CLEAN
    return Report(verdict, findings, observed)


UNAVAILABLE_REPORT = Report(Verdict.SUSPICIOUS, (UNAVAILABLE,), ())
