"""Zoiko iD Pass selective disclosure checks (ZID-CP-WF11 05.05, 05.06, PASS-07 data minimization). Pure domain.

What a holder approves is the exact list of claim names for one signed request. What reaches the verifier must be exactly that list: an extra
disclosure (a hidden date of birth, a portrait) or a missing one is refused, never silently accepted or "fixed" (05.05 items 1, 2, 4).
"""

from __future__ import annotations

import base64
import json
from collections.abc import Iterable

# never disclosed by a Pass, whatever a request or a wallet says (05.05 item 1, 08 "False minimal disclosure")
FORBIDDEN = frozenset(
    {
        "date_of_birth",
        "birth_date",
        "birthdate",
        "portrait",
        "face_image",
        "document_number",
        "mrz",
        "document_image",
    }
)


class DisclosureError(ValueError):
    def __init__(self, code: str, detail: str = "") -> None:
        super().__init__(f"{code}: {detail}" if detail else code)
        self.code = code


def approved_set(
    required: Iterable[str], optional_offered: Iterable[str], optional_chosen: Iterable[str]
) -> tuple[str, ...]:
    """Required claims plus only the optional ones the holder chose; nothing pre-selected, nothing outside the request."""
    req, offered, chosen = (
        list(required),
        set(optional_offered),
        list(dict.fromkeys(optional_chosen)),
    )
    if not set(chosen) <= offered:
        raise DisclosureError("CLAIM_NOT_REQUESTED", ",".join(sorted(set(chosen) - offered)))
    out = (*req, *chosen)
    if FORBIDDEN & set(out):
        raise DisclosureError("FORBIDDEN_CLAIM")
    return out


def disclosed_names(sd_jwt_presentation: str) -> list[str]:
    """The claim names in an SD-JWT presentation `<jwt>~<d1>~...~<kb-jwt?>`. Raises on a malformed disclosure."""
    parts = sd_jwt_presentation.split("~")
    if len(parts) < 2 or parts[0].count(".") != 2:
        raise DisclosureError("PRESENTATION_MALFORMED")
    names: list[str] = []
    for d in parts[1:]:
        if not d or d.count(".") == 2:  # empty tail or the key-binding JWT
            continue
        try:
            arr = json.loads(base64.urlsafe_b64decode(d + "=" * (-len(d) % 4)))
        except (ValueError, TypeError) as e:
            raise DisclosureError("PRESENTATION_MALFORMED") from e
        if not isinstance(arr, list) or len(arr) != 3 or not isinstance(arr[1], str):
            raise DisclosureError("PRESENTATION_MALFORMED")
        names.append(arr[1])
    return names


def check_exact(sd_jwt_presentation: str, approved: Iterable[str]) -> list[str]:
    names, want = disclosed_names(sd_jwt_presentation), set(approved)
    if FORBIDDEN & set(names):
        raise DisclosureError("FORBIDDEN_CLAIM")
    if len(names) != len(set(names)) or set(names) - want:
        raise DisclosureError("CLAIMS_EXCEED_APPROVAL")
    if want - set(names):
        raise DisclosureError("CLAIMS_MISSING")
    return names
