"""Rules for a company typed in by hand, and the GLEIF country list (parsing, caching, and what happens when GLEIF is down)."""

import asyncio

import httpx
import pytest
from zid_platform.modules.organization.domain.company_entry import (
    normalise_website,
    registration_number_problem,
    website_problem,
)
from zid_platform.modules.organization.infrastructure import gleif_countries as gc


@pytest.mark.parametrize(
    ("country", "number"),
    [
        ("GB", "12345678"),
        ("GB", "SC123456"),
        ("FR", "552 081 317"),
        ("AU", "004 085 616"),
        ("IN", "U12345MH2010PTC123456"),
        ("IE", "123456"),
        ("BR", "12.345.678/0001-95"),
        ("NG", "RC 123456"),
    ],
)
def test_well_formed_numbers_stand(country: str, number: str) -> None:
    assert registration_number_problem(country, number) is None


@pytest.mark.parametrize(
    ("country", "number"),
    [
        ("GB", "123"),
        ("GB", "ABCDEFGH"),
        ("FR", "12345"),
        ("IN", "12345"),
        ("ZZ", ""),
        ("US", "<script>"),
        ("DE", "x" * 41),
    ],
)
def test_malformed_numbers_are_refused_with_a_sentence(country: str, number: str) -> None:
    assert registration_number_problem(country, number)


def test_website_is_optional_and_checked_when_given() -> None:
    assert website_problem(None) is None and website_problem("  ") is None
    assert (
        website_problem("example.com") is None
        and website_problem("https://example.co.uk/about") is None
    )
    assert (
        website_problem("javascript:alert(1)")
        and website_problem("not a site")
        and website_problem("ftp://example.com")
    )
    assert (
        normalise_website("example.com") == "https://example.com" and normalise_website("") is None
    )


def _doc(*pairs: tuple[str, str]) -> dict:
    return {
        "data": [
            {"type": "countries", "id": c, "attributes": {"code": c, "name": n}} for c, n in pairs
        ]
    }


def test_parse_is_sorted_deduplicated_and_cleans_the_article() -> None:
    out = gc.parse(
        _doc(
            ("GB", "United Kingdom of Great Britain and Northern Ireland (the)"),
            ("AF", "Afghanistan"),
            ("AF", "Afghanistan"),
            ("XX1", "bad"),
            ("AL", "Albania"),
        )
    )
    assert [c["code"] for c in out] == ["AF", "AL", "GB"]
    assert out[2]["name"] == "United Kingdom of Great Britain and Northern Ireland"


def test_countries_are_cached_then_survive_an_outage() -> None:
    gc.reset_cache()
    calls = {"n": 0, "up": True}

    def handler(req: httpx.Request) -> httpx.Response:
        calls["n"] += 1
        return (
            httpx.Response(200, json=_doc(("AF", "Afghanistan"), ("AL", "Albania")))
            if calls["up"]
            else httpx.Response(503)
        )

    transport = httpx.MockTransport(handler)
    first = asyncio.run(gc.countries(transport, now=1000.0))
    again = asyncio.run(gc.countries(transport, now=1100.0))
    assert (
        [c["code"] for c in first["countries"]] == ["AF", "AL"]
        and calls["n"] == 1
        and again["stale"] is False
    )
    calls["up"] = False
    stale = asyncio.run(gc.countries(transport, now=1000.0 + gc.TTL_S + 1))
    assert stale["countries"] and stale["stale"] is True


def test_an_outage_with_nothing_cached_answers_empty_not_an_error() -> None:
    gc.reset_cache()
    transport = httpx.MockTransport(lambda req: httpx.Response(500))
    out = asyncio.run(gc.countries(transport, now=5.0))
    assert out == {"countries": [], "source": "unavailable", "stale": False}
    gc.reset_cache()


def test_gleif_search_carries_address_authority_and_lei_status_without_inventing_any() -> None:
    from datetime import UTC, datetime

    from zid_platform.modules.organization.infrastructure.kyb_adapters import GleifKyb

    rec = {
        "id": "5493001KJTIIGC8Y1R12",
        "attributes": {
            "entity": {
                "legalName": {"name": "ACME TRADING LIMITED"},
                "jurisdiction": "GB",
                "registeredAs": "12345678",
                "registeredAt": {"id": "RA000585"},
                "status": "ACTIVE",
                "legalAddress": {
                    "language": "en",
                    "addressLines": ["1 High Street", "Floor 2"],
                    "city": "London",
                    "country": "GB",
                    "postalCode": "E1 6AN",
                },
            },
            "registration": {"status": "ISSUED"},
        },
    }
    bare = {
        "id": "9999000000000000000X",
        "attributes": {"entity": {"legalName": {"name": "ACME HOLDINGS"}, "jurisdiction": "GB"}},
    }
    seen: list[str] = []

    def handler(req: httpx.Request) -> httpx.Response:
        seen.append(str(req.url))
        return httpx.Response(200, json={"data": [rec, bare]})

    found = asyncio.run(
        GleifKyb(httpx.MockTransport(handler)).search("Acme", "GB", datetime.now(UTC))
    )
    assert (
        "filter%5Bentity.legalAddress.country%5D=GB" in seen[0]
        or "filter[entity.legalAddress.country]=GB" in seen[0]
    )
    top = next(c for c in found if c.lei == "5493001KJTIIGC8Y1R12")
    assert (
        top.address == "1 High Street, Floor 2, London, GB, E1 6AN"
        and top.registration_authority_id == "RA000585"
        and top.lei_status == "ISSUED"
    )
    empty = next(c for c in found if c.lei == "9999000000000000000X")
    assert (
        empty.address is None
        and empty.registration_authority_id is None
        and empty.lei_status is None
    )


def test_a_company_entered_by_name_only_gets_a_stand_in_number_that_never_matches_a_certificate() -> (
    None
):
    from zid_platform.modules.organization.domain import certificate_read as cr
    from zid_platform.modules.organization.domain.company_entry import is_unstated, unstated_number

    n = unstated_number("IN", "Maruti Suzuki India Limited")
    assert (
        is_unstated(n)
        and len(n) <= 40
        and n == unstated_number("in", "  maruti  suzuki INDIA limited ")
    )
    assert n != unstated_number("IN", "Another Company Limited") and n != unstated_number(
        "GB", "Maruti Suzuki India Limited"
    )
    page = "CERTIFICATE OF INCORPORATION\nThe Registrar certifies that Maruti Suzuki India Limited is this day incorporated under the Companies Act\nCorporate Identity Number L34103DL1981PLC011375\nIncorporated on 24 February 1981\n"
    out = cr.compare(page, claimed_name="Maruti Suzuki India Limited", claimed_number=n)
    assert (
        out["verdict"] == cr.NOT_ENOUGH and out["name"] == cr.MATCH
    )  # the name agrees, but with no number claimed it is never "consistent": a person decides
    other = cr.compare(page, claimed_name="Totally Different Trading Co", claimed_number=n)
    assert other["verdict"] == cr.CONTRADICTS
