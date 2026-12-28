"""The rules of unlimited identity verification for a chosen company (CR-210). Pure, no I/O."""

from __future__ import annotations

from datetime import date
from typing import Any

from zid_platform.modules.verify_api.domain.model import PartnerError


def check_grant(reason: str) -> str:
    clean = " ".join((reason or "").split())
    if not 10 <= len(clean) <= 500:
        raise PartnerError(
            "VALIDATION_FAILED", "Say why in 10 to 500 characters. It is kept on the record."
        )
    return clean


def in_force(row: dict[str, Any] | None) -> bool:
    """In force until an operator takes it away. There is no end date and no limit."""
    return row is not None and row["revoked_at"] is None


def covers_month(row: dict[str, Any], first: date, following: date) -> bool:
    """Was it in force at any moment of the month? A month it touches is not charged."""
    ended = row["revoked_at"]
    return bool(row["granted_at"].date() < following and (ended is None or ended.date() >= first))
