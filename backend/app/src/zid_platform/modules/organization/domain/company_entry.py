"""What an applicant may type in for a company the GLEIF search could not find (pure rules, no I/O).

A company entered by hand is a claim to be checked, never a finding: nothing here marks it verified, and it never gets an LEI. These rules only reject what cannot be a
registration number or a web address, so the certificate reading and the company check start from something well formed. Where a country's number format is well known it is
checked; for every other country only the characters and length are, because a wrong guess would turn away a real company.
"""

from __future__ import annotations

import hashlib
import re
from urllib.parse import urlsplit

_GENERIC = re.compile(r"[A-Za-z0-9][A-Za-z0-9 ./\-]{0,39}")
# Formats that are public and stable. A number that does not fit is refused with the format named; the register itself still decides whether it exists.
_FORMATS: dict[str, tuple[re.Pattern[str], str]] = {
    "GB": (
        re.compile(r"(?:[A-Z]{2}[0-9]{6}|[0-9]{8}|[A-Z]{2}[0-9]{5}[A-Z0-9])"),
        "a UK company number is 8 characters: 8 digits, or two letters then digits (for example SC123456)",
    ),
    "FR": (re.compile(r"[0-9]{9}|[0-9]{14}"), "a French SIREN has 9 digits (SIRET, 14)"),
    "AU": (re.compile(r"[0-9]{9}|[0-9]{11}"), "an Australian ACN has 9 digits (ABN, 11)"),
    "IN": (
        re.compile(r"[A-Z][0-9]{5}[A-Z]{2}[0-9]{4}[A-Z]{3}[0-9]{6}"),
        "an Indian CIN has 21 characters, for example U12345MH2010PTC123456",
    ),
    "SG": (
        re.compile(r"[0-9]{8,9}[A-Z]|[0-9]{4}[0-9]{5}[A-Z]|[TSR][0-9]{2}[A-Z]{2}[0-9]{4}[A-Z]"),
        "a Singapore UEN is 9 or 10 characters, for example 201912345K",
    ),
    "IE": (re.compile(r"[0-9]{1,7}"), "an Irish company number is up to 7 digits"),
}


UNSTATED = "UNSTATED-"


def unstated_number(country: str, legal_name: str) -> str:
    """The stand-in number for a company entered by name only. It is not a registration number: it keeps one claim per company and country, never matches a certificate, and
    is never shown as if it were a number (see `is_unstated`)."""
    digest = hashlib.sha256(
        f"{country.upper()}|{' '.join(legal_name.split()).casefold()}".encode()
    ).hexdigest()
    return f"{UNSTATED}{digest[:10].upper()}"


def is_unstated(number: str) -> bool:
    return number.startswith(UNSTATED)


def tidy_number(value: str) -> str:
    """Spaces collapsed and trimmed. Dashes and dots are kept: they can belong to a number."""
    return " ".join(value.split())


def registration_number_problem(country: str, number: str) -> str | None:
    """None when the number can stand; otherwise a sentence an applicant can act on."""
    n = tidy_number(number)
    if not n:
        return "Enter the company registration number."
    if not _GENERIC.fullmatch(n):
        return "A registration number uses letters, digits, spaces, dots, dashes or slashes, and is at most 40 characters."
    fmt = _FORMATS.get(country.upper())
    if fmt is not None:
        compact = re.sub(r"[ .\-/]", "", n).upper()
        if not fmt[0].fullmatch(compact):
            return f"This does not look like a registration number for {country.upper()}: {fmt[1]}."
    return None


def website_problem(value: str | None) -> str | None:
    """The website is optional; when given it must be an http(s) address with a host."""
    if value is None or not value.strip():
        return None
    v = value.strip()
    if len(v) > 300:
        return "The website address is too long."
    parts = urlsplit(v if "://" in v else f"https://{v}")
    host = parts.hostname or ""
    if parts.scheme not in ("http", "https") or "." not in host or " " in v:
        return "Enter a website address such as https://example.com."
    return None


def normalise_website(value: str | None) -> str | None:
    if value is None or not value.strip():
        return None
    v = value.strip()
    return v if "://" in v else f"https://{v}"
