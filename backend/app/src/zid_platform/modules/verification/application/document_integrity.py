"""The edited-document check on a capture (CR-196): asks the imaging sidecar to measure the photograph as it arrived, and judges the measurements.

`ZID_VERIFY_DOC_INTEGRITY` decides what it does:
    off      (default) nothing runs
    shadow   it runs and logs what it would have done; no capture is treated differently
    enforce  EDITED refuses the photograph before the face match; SUSPICIOUS sends an otherwise-approved check to a person; a check that could not run is treated as SUSPICIOUS
Anything else in the variable is read as `off`.
"""

from __future__ import annotations

import base64
import logging
import os
from typing import Any

import httpx

from zid_platform.modules.verification.application.idv_document import DocumentReading
from zid_platform.modules.verification.domain import document_integrity as di
from zid_platform.modules.verification.infrastructure import aadhaar_qr_signature as signer
from zid_platform.modules.verification.infrastructure import image_inspect as client

log = logging.getLogger(__name__)

OFF, SHADOW, ENFORCE = "off", "shadow", "enforce"


def mode() -> str:
    value = os.environ.get("ZID_VERIFY_DOC_INTEGRITY", OFF).strip().lower()
    return value if value in (SHADOW, ENFORCE) else OFF


def pixels_on() -> bool:
    return os.environ.get("ZID_VERIFY_DOC_INTEGRITY_PIXELS", "off").strip().lower() == "on"


def _mrz_name(reading: DocumentReading) -> str | None:
    printed = reading.printed
    if not printed or reading.checks.get("MRZ_CHECK_DIGITS") != "PASS":
        return None
    name = f"{printed.get('given_names', '')} {printed.get('surname', '')}".strip()
    return name or None


async def measure(
    raw: bytes, *, transport: httpx.AsyncBaseTransport | None = None
) -> di.Measurements:
    """Raises `ImagingUnavailable` when the sidecar cannot answer or answers something unreadable."""
    answer: dict[str, Any] = await client._post(
        "/integrity", {"image_base64": base64.b64encode(raw).decode()}, transport
    )
    found = di.parse_measurements(answer)
    if found is None:
        raise client.ImagingUnavailable("IMAGING_ANSWER_UNREADABLE")
    return found


async def check(
    raw: bytes,
    *,
    name: str | None,
    reading: DocumentReading,
    case_id: str,
    transport: httpx.AsyncBaseTransport | None = None,
) -> di.Report | None:
    """The report to act on, or None when nothing is to be acted on (the check is off, or in shadow). Never raises for a sidecar that is down.

    `raw` must be the photograph as it was received and must already have passed the malware scan. The log line carries codes and the case id only: nothing read off the document."""
    now = mode()
    if now == OFF:
        return None
    try:
        m = await measure(raw, transport=transport)
    except client.ImagingUnavailable as e:
        log.warning("document_integrity case=%s mode=%s unavailable=%s", case_id, now, e.code)
        return di.UNAVAILABLE_REPORT if now == ENFORCE else None
    qrs = [
        (qr, signer.verify(qr))
        for qr in (di.parse_aadhaar_qr(code) for code in m.codes)
        if qr is not None
    ]
    report = di.assess(m, name=name, qrs=qrs, mrz_name=_mrz_name(reading), pixels=pixels_on())
    log.info(
        "document_integrity case=%s mode=%s verdict=%s findings=%s observed=%s",
        case_id,
        now,
        report.verdict.value,
        ",".join(report.findings) or "-",
        ",".join(report.observed) or "-",
    )
    return report if now == ENFORCE else None
