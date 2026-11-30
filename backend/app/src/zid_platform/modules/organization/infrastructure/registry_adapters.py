"""Registry source adapters: GLEIF (ZID-ROOT-001 §4-6; G-W1).

Adapters normalize source facts but keep the source-native status, dates and revision (§4.1).
Transport rules (§4.1 "SSRF-safe, certificate/TLS validated, rate-limited, separately credentialed"):
the base URL is fixed per adapter (never caller input), TLS is verified, redirects are refused,
responses are size-bounded, and an outage is an explicit REGISTRY_UNAVAILABLE - missing data is
never read as revocation.
`transport` lets tests (and a sovereign cell's egress proxy) supply the HTTP transport.
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from datetime import UTC, date, datetime
from typing import Any, Protocol
from urllib.parse import quote

import httpx

from zid_platform.modules.organization.domain.registry import (
    RegistryEntity,
    RegistryError,
    SourceType,
    check_identifier,
)

MAX_BYTES = 1_000_000
TIMEOUT_S = 5.0


class RegistryAdapter(Protocol):
    source_id: str
    namespace: str

    async def lookup(self, identifier: str, now: datetime) -> RegistryEntity: ...


def _date(value: Any) -> date | None:
    try:
        return date.fromisoformat(str(value)) if value else None
    except ValueError:
        return None


async def _get(
    client: httpx.AsyncClient, url: str, headers: dict[str, str] | None = None
) -> tuple[int, dict[str, Any], str]:
    try:
        r = await client.get(url, headers=headers or {})
    except httpx.HTTPError as e:
        raise RegistryError("REGISTRY_UNAVAILABLE", type(e).__name__) from e
    if r.status_code == 404:
        return 404, {}, ""
    if r.status_code != 200:
        raise RegistryError("REGISTRY_UNAVAILABLE", f"source answered {r.status_code}")
    if len(r.content) > MAX_BYTES:
        raise RegistryError("REGISTRY_UNAVAILABLE", "response too large")
    try:
        body = json.loads(r.content)
    except ValueError as e:
        raise RegistryError("REGISTRY_UNAVAILABLE", "response is not JSON") from e
    if not isinstance(body, dict):
        raise RegistryError("REGISTRY_UNAVAILABLE", "unexpected response shape")
    return 200, body, r.headers.get("etag", "")


def _client(base: str, transport: httpx.AsyncBaseTransport | None) -> httpx.AsyncClient:
    return httpx.AsyncClient(
        base_url=base, transport=transport, timeout=TIMEOUT_S, follow_redirects=False, verify=True
    )


@dataclass
class Gleif:
    """GET /lei-records/{lei} (GLEIF API v1, JSON:API). Entity identity only; no roles."""

    transport: httpx.AsyncBaseTransport | None = None
    base_url: str = "https://api.gleif.org/api/v1"
    source_id: str = "gleif"
    namespace: str = "LEI"

    async def lookup(self, identifier: str, now: datetime) -> RegistryEntity:
        lei = check_identifier(self.namespace, identifier)
        async with _client(self.base_url, self.transport) as c:
            status, doc, etag = await _get(
                c, f"/lei-records/{quote(lei)}", {"Accept": "application/vnd.api+json"}
            )
        if status == 404:
            raise RegistryError("ORGANIZATION_NOT_FOUND", "no such LEI")
        attrs = (doc.get("data") or {}).get("attributes") or {}
        entity = attrs.get("entity") or {}
        registration = attrs.get("registration") or {}
        entity_status = str(entity.get("status") or "unknown")
        reg_status = str(registration.get("status") or "unknown")
        juris = str(entity.get("jurisdiction") or "")[:2].upper()
        return RegistryEntity(
            source_id=self.source_id,
            source_type=SourceType.GLEIF,
            namespace=self.namespace,
            identifier=lei,
            jurisdiction=juris,
            legal_name=str((entity.get("legalName") or {}).get("name") or ""),
            source_status=f"{entity_status}/{reg_status}",
            active=entity_status == "ACTIVE" and reg_status == "ISSUED",
            incorporated_on=_date(str(entity.get("creationDate") or "")[:10]),
            officers=(),
            source_revision=etag or str(registration.get("lastUpdateDate") or ""),
            observed_at=now,
        )


def adapter_for(
    namespace: str,
    *,
    transport: httpx.AsyncBaseTransport | None,
) -> RegistryAdapter:
    if namespace == "LEI":
        return Gleif(transport)
    raise RegistryError("ORGANIZATION_SOURCE_UNSUPPORTED", f"no adapter for {namespace}")


def utcnow() -> datetime:
    return datetime.now(UTC)
