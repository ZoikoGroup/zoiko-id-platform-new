"""Test double: an official-register adapter shaped like the UK register (company profile, officers, persons with significant control).

It is NOT part of the product. The product reads GLEIF only (config/kyb/kyb-routing.yaml); these tests need a register-style source with officer
lists to exercise the generic company-check engine (routing, evidence, dual review, register monitoring), which GLEIF cannot supply.
"""

from __future__ import annotations

import hashlib
import json
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import datetime
from urllib.parse import quote

import httpx
from zid_platform.modules.organization.domain.kyb import (
    Candidate,
    Capabilities,
    CompanyFacts,
    KybError,
    RegisterPersonFact,
    RegisterRead,
    SourceKind,
    name_similarity,
    response_hash,
)
from zid_platform.modules.organization.infrastructure.kyb_adapters import (
    MAX_CANDIDATES,
    _address,
    _client,
    _fetch,
    _list,
    _text,
)


@dataclass
class CompaniesHouseKyb:
    """Companies House Public Data API: GET /company/{number}, GET /search/companies. The GB source of record."""

    api_key: Callable[[], str | None]
    transport: httpx.AsyncBaseTransport | None = None
    base_url: str = "https://api.company-information.service.gov.uk"
    adapter_id: str = "companies-house"
    kind: SourceKind = SourceKind.OFFICIAL_REGISTER
    capabilities: Capabilities = field(
        default_factory=lambda: Capabilities(countries=frozenset({"GB"}))
    )

    def _auth(self) -> httpx.BasicAuth:
        key = self.api_key()
        if not key:
            raise KybError("SOURCE_UNAVAILABLE", "no Companies House credential configured")
        return httpx.BasicAuth(key, "")

    async def search(self, query: str, jurisdiction: str, now: datetime) -> list[Candidate]:
        if jurisdiction != "GB":
            return []
        async with _client(self.base_url, self.transport) as c:
            c.auth = self._auth()
            _, _, doc = await _fetch(
                c, "GET", f"/search/companies?q={quote(query)}&items_per_page={MAX_CANDIDATES}"
            )
        items = _list(doc, "items")
        found = [
            Candidate(
                adapter_id=self.adapter_id,
                jurisdiction="GB",
                registry_authority="companies-house",
                registration_number=_text(i.get("company_number")),
                legal_name=_text(i.get("title")),
                registration_status=_text(i.get("company_status")),
                source_uri=f"{self.base_url}/company/{quote(_text(i.get('company_number')))}",
                confidence=name_similarity(query, _text(i.get("title"))),
            )
            for i in items
            if isinstance(i, dict) and _text(i.get("company_number"))
        ]
        return sorted(found, key=lambda x: (-x.confidence, x.registration_number))

    async def get(
        self, registration_number: str, jurisdiction: str, now: datetime
    ) -> CompanyFacts | None:
        if jurisdiction != "GB":
            return None
        async with _client(self.base_url, self.transport) as c:
            c.auth = self._auth()
            status, raw, doc = await _fetch(c, "GET", f"/company/{quote(registration_number)}")
        if status == 404:
            return None
        source_status = _text(doc.get("company_status"))
        return CompanyFacts(
            adapter_id=self.adapter_id,
            source_kind=self.kind,
            jurisdiction="GB",
            registry_authority="companies-house",
            registration_number=_text(doc.get("company_number")) or registration_number,
            legal_name=_text(doc.get("company_name")),
            legal_form=_text(doc.get("type")) or None,
            registration_status=source_status,
            active=source_status == "active",
            registered_address=_address(doc.get("registered_office_address")),
            source_uri=f"{self.base_url}/company/{quote(registration_number)}",
            observed_at=now,
            response_hash=response_hash(raw),
        )

    async def register_people(
        self, registration_number: str, jurisdiction: str, now: datetime
    ) -> RegisterRead:
        """GET /company/{n}/officers and /persons-with-significant-control (Companies House Public Data API). A list the register says
        is longer than what we read is UNAVAILABLE, never a partial answer that looks complete."""
        if jurisdiction != "GB":
            return RegisterRead("NOT_APPLICABLE", source=self.adapter_id)
        number = quote(registration_number)
        async with _client(self.base_url, self.transport) as c:
            c.auth = self._auth()
            _, _, officers = await _fetch(
                c, "GET", f"/company/{number}/officers?items_per_page=100"
            )
            _, _, pscs = await _fetch(
                c, "GET", f"/company/{number}/persons-with-significant-control?items_per_page=100"
            )
        people: list[RegisterPersonFact] = []
        for doc, kind in ((officers, "OFFICER"), (pscs, "PSC")):
            items = [i for i in _list(doc, "items") if isinstance(i, dict)]
            total = doc.get("total_results")
            if isinstance(total, int) and total > len(items):
                raise KybError(
                    "SOURCE_UNAVAILABLE", "the register list is longer than the page read"
                )
            for i in items:
                ceased = (
                    bool(i.get("ceased")) or bool(i.get("ceased_on")) or bool(i.get("resigned_on"))
                )
                role_or_kind = (
                    _text(i.get("officer_role")) if kind == "OFFICER" else _text(i.get("kind"))
                )
                entity = kind == "PSC" and not role_or_kind.startswith("individual")
                if kind == "OFFICER":
                    entity = _text(i.get("officer_role")).startswith("corporate")
                birth = i.get("date_of_birth")
                year = _text(birth.get("year")) if isinstance(birth, dict) else ""
                people.append(
                    RegisterPersonFact(
                        kind=kind,
                        name=_natural_name(_text(i.get("name"))),
                        entity=entity,
                        natures=tuple(_text(n) for n in i.get("natures_of_control", []) if _text(n))
                        if kind == "PSC"
                        else (role_or_kind,),
                        ceased=ceased,
                        birth_year=year or None,
                    )
                )
        canonical = json.dumps(
            sorted(
                [p.kind, p.name, p.entity, list(p.natures), p.ceased, p.birth_year or ""]
                for p in people
            ),
            separators=(",", ":"),
        )
        return RegisterRead(
            "OK",
            tuple(people),
            hashlib.sha256(canonical.encode("utf-8")).hexdigest(),
            self.adapter_id,
        )


def _natural_name(name: str) -> str:
    """Companies House writes an individual as "SURNAME, Forename Middle"; screening and declarations use natural order."""
    if "," in name:
        surname, _, rest = name.partition(",")
        return f"{rest.strip()} {surname.strip()}".strip()
    return name
