"""The password fallback sign-in (ZID-AUTH-001 §15, §28). Pure domain, no I/O.

A password is never phishing-resistant, so a session it starts is AAL-Z1 with amr `pwd` and every action that needs more asks for a passkey
step-up. It exists so a person who has lost their passkey can still get in and add a new one. The hash is the same salted scrypt the Operator
Console uses; what differs is where the failed-attempt count lives: in the database, so every node of a cell counts the same attempts.
"""

from __future__ import annotations

from datetime import datetime, timedelta

from zid_platform.modules.authentication.domain.authenticator import AuthnError
from zid_platform.modules.authentication.domain.operator_password import (
    DECOY_HASH,
    LOCKOUT_SECONDS,
    MAX_FAILURES,
    MIN_LENGTH,
    hash_password,
    valid_hash,
    verify_password,
)

MAX_LENGTH = 128
PASSWORD_AAL = 1
PASSWORD_AMR = ("pwd",)
AUTHENTICATION_CONTEXT = "native:password"
LOCKOUT = timedelta(seconds=LOCKOUT_SECONDS)

__all__ = [
    "AUTHENTICATION_CONTEXT",
    "DECOY_HASH",
    "LOCKOUT",
    "MAX_FAILURES",
    "MAX_LENGTH",
    "MIN_LENGTH",
    "PASSWORD_AAL",
    "PASSWORD_AMR",
    "after_failure",
    "check_new_password",
    "hash_new_password",
    "is_locked",
    "shaped_for_check",
    "valid_hash",
    "verify_password",
]


def check_new_password(password: str) -> None:
    """A new password is 12 to 128 characters and not blank. Length is the rule that matters (NIST SP 800-63B): no composition tricks."""
    if len(password) < MIN_LENGTH:
        raise AuthnError("PASSWORD_TOO_SHORT", f"at least {MIN_LENGTH} characters")
    if len(password) > MAX_LENGTH:
        raise AuthnError("PASSWORD_TOO_LONG", f"at most {MAX_LENGTH} characters")
    if not password.strip():
        raise AuthnError("PASSWORD_TOO_SHORT", "not blank")


def hash_new_password(password: str) -> str:
    check_new_password(password)
    return hash_password(password)


def shaped_for_check(password: str) -> bool:
    """Whether a typed password is even worth hashing: an over-long one never matches and must not cost the server a scrypt of its size."""
    return 0 < len(password) <= MAX_LENGTH


def is_locked(locked_until: datetime | None, now: datetime) -> bool:
    return locked_until is not None and locked_until > now


def after_failure(
    failed_attempts: int, locked_until: datetime | None, now: datetime
) -> tuple[int, datetime | None]:
    """MAX_FAILURES wrong passwords in a row lock the sign-in for LOCKOUT_SECONDS; an expired lock starts the count again."""
    count = 0 if locked_until is not None and locked_until <= now else failed_attempts
    count += 1
    return (count, now + LOCKOUT) if count >= MAX_FAILURES else (count, None)
