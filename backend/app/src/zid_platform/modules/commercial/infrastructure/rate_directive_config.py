"""Load the price directive's two staged data files (`backend/config/commercial/sku-catalogue.yaml`, `price-book-2026-12.yaml`; ZID_PLATFORM_CONFIG overrides the root).

Read once. Nothing here is a live price: the lines become a DRAFT rate card, and only the card's three approvals make them live.
"""

from __future__ import annotations

from functools import lru_cache
from typing import Any

import yaml

from zid_platform.modules.commercial.domain.rate_directive import (
    Market,
    SkuInfo,
    parse_markets,
    parse_skus,
)
from zid_platform.modules.commercial.infrastructure.bands import CONFIG

BOOK_FILE = "price-book-2026-12.yaml"


def _read(name: str) -> dict[str, Any]:
    return yaml.safe_load((CONFIG / "commercial" / name).read_text(encoding="utf-8")) or {}


@lru_cache(maxsize=1)
def directive_skus() -> dict[str, SkuInfo]:
    return parse_skus(_read("sku-catalogue.yaml"))


@lru_cache(maxsize=1)
def directive_book() -> dict[str, Any]:
    return _read(BOOK_FILE)


def directive_markets() -> dict[str, Market]:
    return parse_markets(directive_book())


__all__ = ["directive_book", "directive_markets", "directive_skus"]
