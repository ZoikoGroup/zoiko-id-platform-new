"""Credential inventory view (Credentials & Evidence console page).

Pure functions over the rows `credential_store.list_issued` and `list_trust` return. Nothing here reads a
document or a personal identifier: the console shows an opaque reference, the claim category, the state a
person can act on, and the issuer. "Valid is not sufficient": a credential whose status list entry reads
VALID is only ACTIVE here when its issuer also resolves to a current trust record.
"""

from __future__ import annotations

from collections import Counter
from datetime import UTC, datetime
from typing import Any
from urllib.parse import urlparse

REF_PREFIX = "cred_"
REF_HEX = 12
CATEGORIES = ("Identity", "Authority", "Qualification", "Other")
STATES = ("ACTIVE", "ATTENTION", "SUSPENDED", "REVOKED", "EXPIRED")

_CATEGORY_WORDS = (
    (
        "Authority",
        (
            "authority",
            "mandate",
            "delegation",
            "director",
            "signator",
            "role",
            "employee",
            "officer",
        ),
    ),
    (
        "Qualification",
        (
            "qualification",
            "licen",
            "certificate",
            "degree",
            "diploma",
            "profession",
            "accredit",
            "bar_",
            "regulat",
        ),
    ),
    (
        "Identity",
        ("identity", "pid", "passport", "national_id", "age_", "over_", "person", "mdl", "driving"),
    ),
)


def opaque_ref(credential_id: str) -> str:
    """A short reference that carries no meaning of its own; the console never shows the raw identifier."""
    return REF_PREFIX + credential_id.replace("-", "")[:REF_HEX].lower()


def claim_category(credential_type: str) -> str:
    t = credential_type.lower()
    for category, words in _CATEGORY_WORDS:
        if any(w in t for w in words):
            return category
    return "Other"


def issuer_label(identifier: str) -> str:
    """Host of an issuer URL, else the identifier itself; never longer than a table cell can hold."""
    host = urlparse(identifier).netloc if "://" in identifier else ""
    return (host or identifier)[:80]


def _current_trust(trust: list[dict[str, Any]], now: datetime) -> dict[str, dict[str, Any]]:
    out: dict[str, dict[str, Any]] = {}
    for t in trust:
        if t.get("status") != "ACTIVE":
            continue
        if datetime.fromisoformat(t["valid_to"]) <= now:
            continue
        out.setdefault(t["issuer_identifier"], t)
    return out


def derive(
    row: dict[str, Any], trusted: dict[str, dict[str, Any]], now: datetime
) -> dict[str, Any]:
    """One console row: state and the reasons behind it."""
    status = row["status"]
    expires = datetime.fromisoformat(row["expires_at"]) if row["expires_at"] else None
    reasons: list[str] = []
    if status == "VALID" and expires is not None and expires <= now:
        status = "EXPIRED"
    issuer = trusted.get(row["issuer_identifier"])
    if status == "VALID":
        if issuer is None:
            reasons.append("SOURCE_UNRESOLVED")
        elif row["credential_type"] not in issuer["credential_types"]:
            reasons.append("TYPE_NOT_COVERED_BY_ISSUER_TRUST")
        state = "ATTENTION" if reasons else "ACTIVE"
    elif status == "UNKNOWN":
        state, reasons = "ATTENTION", ["STATUS_UNKNOWN"]
    else:
        state = status  # SUSPENDED | REVOKED | EXPIRED
    return {
        "credential_ref": opaque_ref(row["credential_id"]),
        "credential_id": row["credential_id"],
        "claim_category": claim_category(row["credential_type"]),
        "credential_type": row["credential_type"],
        "format": row["format"],
        "state": state,
        "status": row["status"],
        "reasons": reasons,
        "issued_at": row["issued_at"],
        "expires_at": row["expires_at"],
        "issuer_identifier": row["issuer_identifier"],
        "issuer_label": issuer_label(row["issuer_identifier"]) if issuer is not None else None,
        "source_resolved": issuer is not None,
    }


def build(
    rows: list[dict[str, Any]], trust: list[dict[str, Any]], now: datetime | None = None
) -> list[dict[str, Any]]:
    at = now or datetime.now(UTC)
    trusted = _current_trust(trust, at)
    return [derive(r, trusted, at) for r in rows]


def summarize(items: list[dict[str, Any]], now: datetime | None = None) -> dict[str, Any]:
    counts = Counter(i["state"] for i in items)
    return {
        "active": counts.get("ACTIVE", 0),
        "attention": counts.get("ATTENTION", 0),
        "by_state": {s: counts.get(s, 0) for s in STATES},
        "total": len(items),
        "as_of": (now or datetime.now(UTC)).isoformat(),
    }


def filter_items(
    items: list[dict[str, Any]],
    *,
    q: str | None = None,
    claim: str | None = None,
    state: str | None = None,
    issuer: str | None = None,
) -> list[dict[str, Any]]:
    needle = (q or "").strip().lower()
    out = []
    for i in items:
        if (
            needle
            and needle not in i["credential_ref"]
            and needle not in i["credential_id"].lower()
        ):
            continue
        if claim and i["claim_category"] != claim:
            continue
        if state and i["state"] != state:
            continue
        if issuer and i["issuer_identifier"] != issuer:
            continue
        out.append(i)
    return out


def facets(items: list[dict[str, Any]]) -> dict[str, list[str]]:
    return {
        "claims": sorted({i["claim_category"] for i in items}),
        "issuers": sorted({i["issuer_identifier"] for i in items}),
    }


def sufficiency(item: dict[str, Any], now: datetime | None = None) -> list[dict[str, Any]]:
    """The checks behind a state, so a reader sees why a valid signature is or is not enough."""
    at = now or datetime.now(UTC)
    expires = datetime.fromisoformat(item["expires_at"]) if item["expires_at"] else None
    return [
        {"check": "status_list", "ok": item["status"] == "VALID", "detail": item["status"]},
        {
            "check": "not_expired",
            "ok": expires is None or expires > at,
            "detail": "NO_EXPIRY" if expires is None else item["expires_at"],
        },
        {
            "check": "issuer_resolved",
            "ok": item["source_resolved"],
            "detail": "RESOLVED" if item["source_resolved"] else "SOURCE_UNRESOLVED",
        },
    ]
