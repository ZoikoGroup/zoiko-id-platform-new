"""Measurements for spotting an edited document photograph (CR-196). Served by server.py as POST /integrity.

  -> {"format": "JPEG", "software": ["Adobe Photoshop 25.0"], "ai_markers": [], "codes": ["<text of a QR or barcode>"],
      "ela_outlier_fraction": 0.004, "copy_move_matches": 3, "screen_peak": 4.1}

It reads the file AS IT ARRIVED: /sanitize removes the metadata and re-compresses the picture, which destroys most of what is measured here. It measures and never
judges: the backend (verification/domain/document_integrity.py) decides what a number means. A measurement that could not be taken is null, never a zero. Nothing is
kept or logged. Everything used is free for commercial use: Pillow (HPND), NumPy (BSD), OpenCV (Apache 2.0), zxing-cpp (Apache 2.0).
"""

from __future__ import annotations

import base64
import binascii
import io
import re

import cv2
import numpy as np
import zxingcpp
from PIL import Image, ImageChops, ImageOps

MAX_CODES = 6
MAX_CODE_TEXT = 16_000  # an Aadhaar secure QR is a few thousand digits
MAX_METADATA_SCAN = 512 * 1024  # metadata sits at the front of a file (and a C2PA manifest occasionally at the end)
MAX_SOFTWARE = 8

# What a generator writes about its own output. The IPTC terms are the standard way (also inside C2PA manifests); the others are what common tools leave.
_AI_MARKERS = {
    "IPTC_TRAINED_ALGORITHMIC_MEDIA": re.compile(rb"trainedAlgorithmicMedia"),
    "IPTC_COMPOSITE_WITH_AI": re.compile(rb"compositeWithTrainedAlgorithmicMedia"),
    "IPTC_COMPOSITE_SYNTHETIC": re.compile(rb"compositeSynthetic"),
    "STABLE_DIFFUSION_PARAMETERS": re.compile(rb"Negative prompt:|sd-metadata|invokeai_metadata"),
    "COMFYUI_WORKFLOW": re.compile(rb'"class_type"\s*:\s*"KSampler'),
    "GENERATOR_NAME": re.compile(rb"Midjourney|DALL-E|DALL\xc2\xb7E|Adobe Firefly|Stable Diffusion|NovelAI", re.IGNORECASE),
}
_XMP_TOOL = re.compile(rb"""(?:CreatorTool|softwareAgent)(?:="|='|>)([^"'<]{2,120})""")
_EXIF_SOFTWARE, _EXIF_PROCESSING = 0x0131, 0x000B


def software_of(img: Image.Image, head: bytes) -> list[str]:
    """Every program the file says touched it: EXIF Software, XMP CreatorTool and history, PNG text."""
    found: list[str] = []
    exif = img.getexif()
    for tag in (_EXIF_SOFTWARE, _EXIF_PROCESSING):
        value = exif.get(tag)
        if isinstance(value, str):
            found.append(value)
    for key in ("Software", "software"):
        value = img.info.get(key)
        if isinstance(value, str):
            found.append(value)
    found += [m.decode("utf-8", "replace") for m in _XMP_TOOL.findall(head)]
    clean = [" ".join(s.replace("\x00", " ").split())[:120] for s in found]
    return list(dict.fromkeys(s for s in clean if s))[:MAX_SOFTWARE]


def ai_markers_of(img: Image.Image, head: bytes) -> list[str]:
    # a PNG may keep its text compressed, so what Pillow decoded is searched as well as the raw bytes
    text = head + " ".join(f"{k}={v}" for k, v in img.info.items() if isinstance(v, str)).encode("utf-8", "replace")
    return sorted(name for name, pattern in _AI_MARKERS.items() if pattern.search(text))


def codes_of(rgb: Image.Image) -> list[str]:
    """The text of every QR code or barcode that can be read off the picture. A small picture is tried again enlarged: a dense QR needs the pixels."""
    tries = [rgb]
    if max(rgb.size) < 2400:
        k = 2400 / max(rgb.size)
        tries.append(ImageOps.autocontrast(rgb.convert("L")).resize((int(rgb.width * k), int(rgb.height * k)), Image.LANCZOS))
    for candidate in tries:
        texts = [r.text[:MAX_CODE_TEXT] for r in zxingcpp.read_barcodes(candidate) if r.text]
        if texts:
            return list(dict.fromkeys(texts))[:MAX_CODES]
    return []


def ela_outlier_fraction(rgb: Image.Image) -> float | None:
    """Error level analysis, by block: the share of 16x16 blocks whose re-compression error is far above the picture's own typical block. An area pasted or retyped
    after the rest of the picture was compressed tends to stand out. The whole picture being noisy does not."""
    buf = io.BytesIO()
    rgb.save(buf, format="JPEG", quality=90)
    again = Image.open(io.BytesIO(buf.getvalue())).convert("RGB")
    diff = np.asarray(ImageChops.difference(rgb, again).convert("L"), dtype=np.float32)
    rows, cols = diff.shape[0] // 16, diff.shape[1] // 16
    if rows < 8 or cols < 8:
        return None
    blocks = diff[: rows * 16, : cols * 16].reshape(rows, 16, cols, 16).mean(axis=(1, 3))
    limit = float(np.median(blocks)) * 4.0 + 3.0
    return float((blocks > limit).mean())


def copy_move_matches(grey: np.ndarray) -> int | None:
    """The size of the largest group of feature points that reappear elsewhere in the picture at the same offset: what a copied-and-pasted area looks like.
    Printed text repeats itself too, so a high number is a reason to look and nothing more."""
    orb = cv2.ORB_create(nfeatures=2500)
    points, desc = orb.detectAndCompute(grey, None)
    if desc is None or len(points) < 20:
        return None
    groups: dict[tuple[int, int], int] = {}
    for found in cv2.BFMatcher(cv2.NORM_HAMMING).knnMatch(desc, desc, k=2):
        if len(found) < 2:
            continue
        match = found[1]  # the nearest is the point itself
        if match.distance > 20:
            continue
        a, b = points[match.queryIdx].pt, points[match.trainIdx].pt
        dx, dy = b[0] - a[0], b[1] - a[1]
        if dx * dx + dy * dy < 60 * 60:
            continue
        if dx < 0 or (dx == 0 and dy < 0):
            dx, dy = -dx, -dy
        key = (round(dx / 8), round(dy / 8))
        groups[key] = groups.get(key, 0) + 1
    return max(groups.values(), default=0)


def screen_peak(grey: np.ndarray) -> float | None:
    """How strong the strongest fine, regular pattern is, against the typical fine detail. A photograph of a screen carries the screen's pixel grid (moire).
    Security printing is also regular, so this too is only a reason to look."""
    side = min(512, grey.shape[0], grey.shape[1])
    if side < 256:
        return None
    y, x = (grey.shape[0] - side) // 2, (grey.shape[1] - side) // 2
    crop = grey[y : y + side, x : x + side].astype(np.float32)
    window = np.outer(np.hanning(side), np.hanning(side))
    spectrum = np.abs(np.fft.fftshift(np.fft.fft2((crop - crop.mean()) * window)))
    yy, xx = np.ogrid[-side // 2 : side - side // 2, -side // 2 : side - side // 2]
    radius = np.sqrt(yy * yy + xx * xx)
    band = (radius > side * 0.15) & (radius < side * 0.48) & (np.abs(yy) > 3) & (np.abs(xx) > 3)
    values = spectrum[band]
    typical = float(np.median(values))
    return float(values.max() / typical) if typical > 0 else None


def measure(body: dict) -> tuple[int, dict]:
    try:
        raw = base64.b64decode(str(body.get("image_base64", "")), validate=True)
    except (binascii.Error, ValueError):
        return 422, {"error": "IMAGE_NOT_BASE64"}
    if not (raw.startswith(b"\x89PNG\r\n\x1a\n") or raw.startswith(b"\xff\xd8\xff")):
        return 422, {"error": "IMAGE_TYPE_NOT_ALLOWED"}
    try:
        img = Image.open(io.BytesIO(raw))
        fmt = img.format or ""
        img.load()
        upright = ImageOps.exif_transpose(img)
        rgb = upright.convert("RGB")
    except (OSError, Image.DecompressionBombError, Image.DecompressionBombWarning):
        return 422, {"error": "IMAGE_NOT_READABLE"}
    head = raw[:MAX_METADATA_SCAN] + raw[-MAX_METADATA_SCAN // 4 :]
    grey = rgb.convert("L")
    if max(grey.size) > 1200:
        grey.thumbnail((1200, 1200))
    small = np.asarray(grey)
    rounded = lambda v: None if v is None else round(v, 5)  # noqa: E731
    return 200, {
        "format": fmt,
        "software": software_of(img, head),
        "ai_markers": ai_markers_of(img, head),
        "codes": codes_of(rgb),
        "ela_outlier_fraction": rounded(ela_outlier_fraction(rgb)) if fmt == "JPEG" else None,
        "copy_move_matches": copy_move_matches(small),
        "screen_peak": rounded(screen_peak(small)),
    }
