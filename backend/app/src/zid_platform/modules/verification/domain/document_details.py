"""Details the person typed, compared with what the platform itself read from the document photograph (the face-match route, CR-129).

A pure function over text: no network, no image, nothing kept. The reading is a free-text OCR of the whole picture, which is noisy, so the answer for each field is one of three, and only the third is
ever held against the person:

    MATCH      what was typed is on the document
    NOT_READ   the reading was too poor, or the field was not typed, to say either way: it counts for nothing and against nobody
    MISMATCH   the reading is good (a lot of text came back) and what was typed is not in it

A match is a consistency check on the document, not proof of anything: the person who types the details is the person who chose the document, so it never lowers the face threshold."""

from __future__ import annotations

import re
import unicodedata
from datetime import date
from difflib import SequenceMatcher
from itertools import pairwise

MATCH = "MATCH"
MISMATCH = "MISMATCH"
NOT_READ = "NOT_READ"
GOOD_READING = 60  # characters of text: below this the picture was not read well enough to hold anything against anyone
_MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"]
_LOOK_ALIKE = str.maketrans(
    {"O": "0", "Q": "0", "D": "0", "I": "1", "L": "1", "Z": "2", "S": "5", "B": "8"}
)


# Letters that carry no combining mark, folded the way passports and machine-readable zones write them.
_SPECIAL = str.maketrans(
    {
        "ß": "SS",
        "Æ": "AE",
        "æ": "AE",
        "Œ": "OE",
        "œ": "OE",
        "Ø": "O",
        "ø": "O",
        "Ł": "L",
        "ł": "L",
        "Đ": "D",
        "đ": "D",
        "Þ": "TH",
        "þ": "TH",
        "ı": "I",
    }
)


def fold(text: str) -> str:
    """Upper case with accents taken off (Müller -> MULLER, José -> JOSE, Łukasz -> LUKASZ), so a name typed with or without its accents is compared as the same letters. Letters of other scripts are left as they are:
    they match nothing here, which is the honest answer until a transliteration rule is decided."""
    plain = unicodedata.normalize("NFKD", text.translate(_SPECIAL))
    return "".join(c for c in plain if not unicodedata.combining(c)).upper()


def _words(text: str) -> list[str]:
    return [w for w in re.split(r"[^A-Z]+", fold(text)) if len(w) >= 2]


def _name(text: str, typed: str) -> str:
    wanted = _words(typed)
    if not wanted:
        return NOT_READ
    seen = _words(text)
    if len(text) < GOOD_READING or not seen:
        return NOT_READ
    # The same name is often printed with its parts split or joined differently ("ANILKUMAR" or "ANIL KUMAR"), so a word
    # also counts when it matches two neighbouring words of the reading run together, and two neighbouring typed words
    # run together can match one word of the reading.
    joined_seen = seen + [a + b for a, b in pairwise(seen)]

    def close(a: str, b: str) -> bool:
        return SequenceMatcher(None, a, b).ratio() >= 0.8

    covered = [any(close(w, s) for s in joined_seen) for w in wanted]
    for i in range(len(wanted) - 1):
        if not (covered[i] and covered[i + 1]) and any(
            close(wanted[i] + wanted[i + 1], s) for s in seen
        ):
            covered[i] = covered[i + 1] = True
    found = sum(covered)
    if found == len(wanted) or (len(wanted) >= 3 and found >= len(wanted) - 1):
        return MATCH
    return MISMATCH if found / len(wanted) < 0.5 else NOT_READ


def _fold(value: str) -> str:
    return re.sub(r"[^A-Z0-9]", "", value.upper()).translate(_LOOK_ALIKE)


def _number(text: str, typed: str) -> str:
    wanted = _fold(typed)
    if len(wanted) < 4:
        return NOT_READ
    seen = _fold(text)
    if len(text) < GOOD_READING:
        return NOT_READ
    if wanted in seen:
        return MATCH
    # an Aadhaar card may be shown with its first eight digits covered, so the last four decide
    if len(wanted) == 12 and wanted[-4:] in seen:
        return MATCH
    return MISMATCH


def _birth(text: str, typed: date) -> str:
    if len(text) < GOOD_READING:
        return NOT_READ
    upper = text.upper()
    d, m, y = f"{typed.day:02d}", f"{typed.month:02d}", f"{typed.year}"
    mon = _MONTHS[typed.month - 1]
    squeezed = re.sub(r"\s+", "", upper)
    for form in (
        f"{d}/{m}/{y}",
        f"{d}-{m}-{y}",
        f"{d}.{m}.{y}",
        f"{y}-{m}-{d}",
        f"{d}{mon}{y}",
        f"{d}{mon}{y[2:]}",
    ):
        if form in squeezed:
            return MATCH
    if re.search(r"YEAR\s*OF\s*BIRTH|YOB", upper) and y in upper:
        return MATCH  # some cards print only the year
    return MISMATCH


def compare(
    text: str, *, name: str | None, number: str | None, birth_date: date | None
) -> dict[str, str]:
    """The result for each detail that was typed; a detail not typed is absent."""
    out: dict[str, str] = {}
    if name and name.strip():
        out["name"] = _name(text, name)
    if number and number.strip():
        out["number"] = _number(text, number)
    if birth_date is not None:
        out["birth_date"] = _birth(text, birth_date)
    return out


def contradicted(result: dict[str, str]) -> list[str]:
    """The fields the document clearly contradicts."""
    return sorted(k for k, v in result.items() if v == MISMATCH)
