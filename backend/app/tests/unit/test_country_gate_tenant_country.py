"""The organization's country: declared register first, otherwise the country its own verified company check proved (any country)."""

from __future__ import annotations

import asyncio
from types import SimpleNamespace

import pytest

from zid_platform import country_gate


def run(monkeypatch: pytest.MonkeyPatch, declared: object, verified: str | None) -> str | None:
    async def fake_declared(_c, _t):
        return declared

    async def fake_verified(_c, _t):
        return verified

    monkeypatch.setattr(country_gate, "declared_registration", fake_declared)
    import zid_platform.modules.organization.ports as org_ports

    monkeypatch.setattr(org_ports, "verified_company_country", fake_verified)
    return asyncio.run(country_gate.tenant_country(object(), "t1"))


def test_declared_register_wins(monkeypatch: pytest.MonkeyPatch) -> None:
    assert run(monkeypatch, SimpleNamespace(register_namespace="GB-COH"), "FR") == "GB"


def test_verified_company_check_when_nothing_declared(monkeypatch: pytest.MonkeyPatch) -> None:
    assert run(monkeypatch, None, "GB") == "GB"
    assert run(monkeypatch, None, "IN") == "IN"


def test_unknown_when_neither(monkeypatch: pytest.MonkeyPatch) -> None:
    assert run(monkeypatch, None, None) is None
