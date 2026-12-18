"""The country list for company search, from GLEIF's own reference data (GET /countries: ISO 3166-1 codes and names).

This is a list of places to choose from, nothing more: a country appears whether or not GLEIF holds any company in it, and whether a company there can be
verified is decided separately (the country opening and the routing). The list is kept in memory for a day so a page load does not call GLEIF; if GLEIF cannot be
reached the last good copy is used, and with none the answer is empty, so the page falls back to its own ISO list instead of breaking.
"""

from __future__ import annotations

import logging
import re
import time
from typing import Any

import httpx

log = logging.getLogger(__name__)
BASE_URL = "https://api.gleif.org/api/v1"
TTL_S = 24 * 3600
_cache: dict[str, Any] = {"at": 0.0, "items": []}
_CODE = re.compile(r"[A-Z]{2}")


def _clean(name: str) -> str:
    """GLEIF writes some names ISO-style ("United Arab Emirates (the)"); drop only that article suffix."""
    return re.sub(r"\s*\((?:the)\)$", "", name.strip(), flags=re.IGNORECASE)


def parse(doc: dict[str, Any]) -> list[dict[str, str]]:
    seen: dict[str, str] = {}
    for rec in doc.get("data") or []:
        attrs = (rec or {}).get("attributes") or {}
        code = str(attrs.get("code") or "").strip().upper()
        name = _clean(str(attrs.get("name") or ""))
        if _CODE.fullmatch(code) and name and code not in seen:
            seen[code] = name
    return [
        {"code": c, "name": n}
        for c, n in sorted(seen.items(), key=lambda kv: (kv[1].casefold(), kv[0]))
    ]


async def countries(
    transport: httpx.AsyncBaseTransport | None = None, *, now: float | None = None
) -> dict[str, Any]:
    t = time.monotonic() if now is None else now
    if _cache["items"] and t - float(_cache["at"]) < TTL_S:
        return {"countries": _cache["items"], "source": "gleif", "stale": False}
    try:
        async with httpx.AsyncClient(
            base_url=BASE_URL, transport=transport, timeout=8.0, follow_redirects=False
        ) as c:
            r = await c.get(
                "/countries",
                params={"page[size]": "300", "sort": "code"},
                headers={"Accept": "application/vnd.api+json"},
            )
        if r.status_code != 200:
            raise ValueError(f"status {r.status_code}")
        items = parse(r.json())
        if not items:
            raise ValueError("empty list")
    except (httpx.HTTPError, ValueError) as e:
        log.warning("gleif countries unavailable: %s", type(e).__name__)
        if _cache["items"]:
            return {"countries": _cache["items"], "source": "gleif", "stale": True}
        return {"countries": [], "source": "unavailable", "stale": False}
    _cache["at"], _cache["items"] = t, items
    return {"countries": items, "source": "gleif", "stale": False}


def reset_cache() -> None:  # tests
    _cache["at"], _cache["items"] = 0.0, []
