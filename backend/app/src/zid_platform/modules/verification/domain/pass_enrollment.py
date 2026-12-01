"""Zoiko iD Pass enrollment notice and consent (ZID-CP-WF11 05.01, PASS-02). Pure domain.

Enrollment is a separate, optional choice made after a final proofing decision: it is never pre-selected, never bundled with biometric or marketing
consent, and declining it changes nothing about the proofing result the business already has (05.01 items 2, 3; QA-PASS-008).
The notice says who issues, which wallet holds it, exactly which claims, why, who keeps what, that it is optional, how long records are kept and
whether data leaves the region. Its digest binds the decision to the exact notice shown: a decision on a different or older notice is refused.
"""

from __future__ import annotations

import hashlib
import json
from collections.abc import Sequence
from typing import Any

NOTICE_VERSION = "pass-enrollment-notice/1"
# a locale the notice is written in; any other is served in the default, and both the asked and the served locale are recorded
NOTICE_LOCALES = ("en",)
DEFAULT_LOCALE = "en"

# 05.01 item 6: the route that always stays open, without a wallet and without a smartphone
FALLBACK = {
    "route": "NON_WALLET_VERIFICATION",
    "detail": "Your verification result stays with the business that asked for it. You can verify again without a wallet, or ask support for help.",
}


class EnrollmentError(ValueError):
    def __init__(self, code: str, detail: str = "") -> None:
        super().__init__(f"{code}: {detail}" if detail else code)
        self.code, self.detail = code, detail


def served_locale(asked: str) -> str:
    base = (asked or "").split("-")[0].lower()
    return base if base in NOTICE_LOCALES else DEFAULT_LOCALE


def notice(
    *,
    issuer: str,
    schema_id: str,
    schema_version: int,
    fmt: str,
    claims: Sequence[str],
    market: str,
    retention_days: int,
) -> dict[str, Any]:
    """The notice text, as structured fields the screen renders. No personal data: claim names, not values."""
    return {
        "notice_version": NOTICE_VERSION,
        "issuer": issuer,
        "wallet": {"format": fmt, "holder": "your device"},
        "claims": list(claims),
        "schema": {"schema_id": schema_id, "version": schema_version},
        "purpose": "To let you share these verified facts again, only when you approve each request, without sending your documents again.",
        "custody": "The credential is kept on your device. Zoiko iD keeps a record that it was issued and its status, not a copy of your documents.",
        "optional": "Enrolling is your choice. If you decline, your verification result is unchanged.",
        "retention": f"Issuance and consent records are kept for {retention_days} days, then deleted or anonymized.",
        "transfer": f"Issued from the {market} region. A business you share with receives only the facts you approve in each request.",
        "separate_from": ["biometric processing consent", "marketing"],
        "fallback": dict(FALLBACK),
    }


def digest(n: dict[str, Any]) -> str:
    return hashlib.sha256(json.dumps(n, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def check_decision(
    *,
    decision: str,
    enroll_wallet: bool | None,
    shown_digest: str,
    current_digest: str,
    eligible: bool,
) -> None:
    """Raise unless the decision is a deliberate, informed choice on the notice in force."""
    if shown_digest != current_digest:
        raise EnrollmentError(
            "NOTICE_CHANGED", "The notice has changed; show the current notice and ask again."
        )
    if decision == "ACCEPT":
        if enroll_wallet is not True:  # never inferred, never defaulted (item 3)
            raise EnrollmentError(
                "EXPLICIT_CHOICE_REQUIRED", "Enrolling needs the person's own explicit choice."
            )
        if not eligible:
            raise EnrollmentError(
                "ISSUANCE_NOT_ELIGIBLE", "This verification cannot produce a Pass."
            )
    elif decision != "DECLINE":
        raise EnrollmentError("DECISION_INVALID")
