"""Checks the signature on an Aadhaar secure QR against UIDAI's public certificate (CR-196).

The certificate is operator configuration: `ZID_AADHAAR_QR_CERT` is the path of the PEM file downloaded from UIDAI. With none set, or one that cannot be read, the answer is NOT_CHECKED, never VALID."""

from __future__ import annotations

import logging
import os
from pathlib import Path

from cryptography import x509
from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import padding, rsa

from zid_platform.modules.verification.domain.document_integrity import AadhaarQr, Signature

log = logging.getLogger(__name__)


def _key() -> rsa.RSAPublicKey | None:
    path = os.environ.get("ZID_AADHAAR_QR_CERT", "").strip()
    if not path:
        return None
    try:
        key = x509.load_pem_x509_certificate(Path(path).read_bytes()).public_key()
    except (OSError, ValueError):
        log.error("ZID_AADHAAR_QR_CERT is set but is not a readable PEM certificate")
        return None
    return key if isinstance(key, rsa.RSAPublicKey) else None


def verify(qr: AadhaarQr) -> Signature:
    key = _key()
    if key is None:
        return Signature.NOT_CHECKED
    try:
        key.verify(qr.signature, qr.signed, padding.PKCS1v15(), hashes.SHA256())
    except InvalidSignature:
        return Signature.INVALID
    return Signature.VALID
