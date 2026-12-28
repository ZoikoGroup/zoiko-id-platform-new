"""Is a passkey optional on this platform? One answer for every place that used to demand a strong sign-in.

`ZID_STEP_UP_ENFORCEMENT=off` means a passkey is only one way to sign in: an email and password session is enough, and nobody is asked to confirm with a passkey or to sign in again with one. Any other value keeps the
standard rules (a fresh passkey sign-in for protected actions, recovery codes, removing a sign-in method, linking an identity provider and downloading personal data).
"""

from __future__ import annotations

import os


def passkey_optional() -> bool:
    return os.environ.get("ZID_STEP_UP_ENFORCEMENT", "").strip().lower() == "off"


def assurance_level(level: int) -> int:
    """The level a check should treat a signed-in caller as having. With passkeys optional, any sign-in meets a requirement for a strong one
    (AAL-Z2); nobody who has not signed in at all is raised. What gets recorded (sessions, signatures, evidence) stays the real level."""
    return max(level, 2) if level >= 1 and passkey_optional() else level
