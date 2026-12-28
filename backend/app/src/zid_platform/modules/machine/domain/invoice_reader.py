"""Read the details of a bill from the text OCR found on it (CR-190). Pure.

This is a reader for a draft, never a decision: every field it finds is shown to a person who confirms or corrects it before the bill exists.
It looks for the usual labels in English (invoice number, date, due date, subtotal, tax/VAT/GST, total or amount due) and the currency by
symbol or code. Bank details on a bill are deliberately NOT read: a supplier's account comes from the supplier register, confirmed by a second
person, never from the document asking to be paid.
"""

from __future__ import annotations

import re
from datetime import date
from decimal import Decimal, InvalidOperation
from typing import Any

_MONTHS = {
    m: i + 1
    for i, m in enumerate(
        ("jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec")
    )
}
_SYMBOLS = (
    ("₹", "INR"),
    ("rs.", "INR"),
    ("rs ", "INR"),
    ("£", "GBP"),
    ("€", "EUR"),
    ("a$", "AUD"),
    ("c$", "CAD"),
    ("s$", "SGD"),
    ("$", "USD"),
    ("¥", "JPY"),
)
_CODES = (
    "USD",
    "EUR",
    "GBP",
    "INR",
    "AUD",
    "CAD",
    "SGD",
    "AED",
    "JPY",
    "CHF",
    "NZD",
    "ZAR",
    "SEK",
    "NOK",
    "DKK",
    "HKD",
)
_AMOUNT = r"([0-9]{1,3}(?:[,\s][0-9]{3})*(?:\.[0-9]{2})|[0-9]+(?:\.[0-9]{2}))"
_HEADER_WORDS = re.compile(
    r"\b(invoice|bill to|ship to|tax invoice|receipt|statement|date|page|total|due|qty|quantity|description|amount)\b",
    re.IGNORECASE,
)


def _money(raw: str) -> Decimal | None:
    try:
        v = Decimal(raw.replace(",", "").replace(" ", ""))
    except InvalidOperation:
        return None
    return v if v.is_finite() and v >= 0 else None


def _date(raw: str) -> date | None:
    raw = raw.strip()
    m = re.match(r"^(\d{4})-(\d{1,2})-(\d{1,2})$", raw)
    try:
        if m:
            return date(int(m[1]), int(m[2]), int(m[3]))
        m = re.match(r"^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$", raw)
        if m:  # day first: the common form outside the United States; a person confirms it
            return date(int(m[3]), int(m[2]), int(m[1]))
        m = re.match(r"^(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]{3})[a-z]*\.?,?\s+(\d{4})$", raw)
        if m and m[2].lower() in _MONTHS:
            return date(int(m[3]), _MONTHS[m[2].lower()], int(m[1]))
        m = re.match(r"^([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})$", raw)
        if m and m[1].lower() in _MONTHS:
            return date(int(m[3]), _MONTHS[m[1].lower()], int(m[2]))
    except ValueError:
        return None
    return None


_DATE_RE = r"(\d{4}-\d{1,2}-\d{1,2}|\d{1,2}[/.-]\d{1,2}[/.-]\d{4}|\d{1,2}(?:st|nd|rd|th)?\s+[A-Za-z]{3,9}\.?,?\s+\d{4}|[A-Za-z]{3,9}\.?\s+\d{1,2}(?:st|nd|rd|th)?,?\s+\d{4})"


def _labelled_amount(lines: list[str], labels: str, exclude: str | None = None) -> Decimal | None:
    pat = re.compile(rf"\b(?:{labels})\b", re.IGNORECASE)
    found: Decimal | None = None
    for line in lines:
        if not pat.search(line) or (exclude and re.search(exclude, line, re.IGNORECASE)):
            continue
        amounts = re.findall(_AMOUNT, line)
        if amounts:
            found = _money(
                amounts[-1]
            )  # the last amount on the line is the figure; a later matching line wins (totals sit at the bottom)
    return found


def read_invoice(text: str) -> dict[str, Any]:
    """{field: value} for what was found; `found` lists the fields read. Amounts are decimal strings, dates ISO."""
    lines = [" ".join(x.split()) for x in text.splitlines() if x.strip()]
    flat = "\n".join(lines)
    out: dict[str, Any] = {}

    # the first label on one line followed by a code holding a digit ("bill approval" or "Tax Invoice" on its own line are not references)
    for m in re.finditer(
        r"\b(?:invoice|inv|bill)[ \t]*(?:no\.?|number|num|#)?[ \t]*[:#.]?[ \t]*([A-Z0-9][A-Z0-9\-/]{2,30})\b",
        flat,
        re.IGNORECASE,
    ):
        if re.search(r"\d", m[1]):
            out["reference"] = m[1].upper()
            break

    for label, key in (
        ("due(?:\\s+date)?|payment\\s+due|pay\\s+by", "due_date"),
        ("invoice\\s+date|date\\s+of\\s+issue|issue\\s+date|dated|date", "issue_date"),
    ):
        for line in lines:
            if key == "issue_date" and re.search(r"\bdue\b", line, re.IGNORECASE):
                continue
            hit = re.search(rf"\b(?:{label})\b\s*[:\-]?\s*{_DATE_RE}", line, re.IGNORECASE)
            if hit:
                d = _date(hit[1])
                if d:
                    out[key] = d.isoformat()
                    break

    total = _labelled_amount(
        lines,
        r"amount\s+due|balance\s+due|total\s+due|grand\s+total|invoice\s+total|total",
        exclude=r"sub\s*-?\s*total",
    )
    if total is not None and total > 0:
        out["amount"] = f"{total:.2f}"
    sub = _labelled_amount(lines, r"sub\s*-?\s*total|net\s+amount|taxable\s+value")
    if sub is not None:
        out["subtotal"] = f"{sub:.2f}"
    tax = _labelled_amount(
        lines,
        r"tax|vat|gst|igst",
        exclude=r"sub\s*-?\s*total|total\s+(?:incl|including)|before\s+tax|tax\s+invoice|tax\s+id|gstin|vat\s+(?:no|number|reg)",
    )
    if tax is not None:
        out["tax_amount"] = f"{tax:.2f}"

    lowered = flat.lower()
    for code in _CODES:
        if re.search(rf"\b{code}\b", flat):
            out["currency"] = code
            break
    else:
        for sym, code in _SYMBOLS:
            if sym in lowered:
                out["currency"] = code
                break

    for line in lines[:12]:
        if (
            len(line) > 60
            or _HEADER_WORDS.search(line)
            or not re.search(r"[A-Za-z]{2}", line)
            or "@" in line
        ):
            continue
        if re.fullmatch(r"[\d\s,./:#-]+", line):
            continue
        out["vendor"] = re.sub(r"\s*\((?:[^)]*)\)\s*$", "", line).strip()[:160] or line[:160]
        break

    out["found"] = sorted(k for k in out if k != "found")
    return out


def read_quote(text: str) -> dict[str, Any]:
    """What a supplier's quotation says, for a purchase request (CR-208): the invoice reader's vendor, amount and currency, and what is being
    bought, taken from the lines between the "Item" or "Description" heading and the totals."""
    out = read_invoice(text)
    items: list[str] = []
    inside = False
    for line in (" ".join(x.split()) for x in text.splitlines()):
        if not line:
            continue
        if re.match(r"(item|description|particulars)\b", line, re.IGNORECASE):
            inside = True
        elif re.match(r"(sub\s*-?\s*total|total|tax|vat|gst)\b", line, re.IGNORECASE):
            break
        elif inside:
            item = re.sub(
                r"(\s+(?:[A-Z]{3}\s*)?(?:[0-9]{1,3}(?:,[0-9]{3})+|[0-9]+)\.[0-9]{2})+\s*$", "", line
            ).strip()
            if re.search(r"[A-Za-z]{2}", item):
                items.append(item)
    if items:
        out["description"] = "; ".join(items)[:500]
        out["found"] = sorted({*out["found"], "description"})
    return out
