"""Proof of authority is mandatory (30 Nov 2026): a company found only as an LEI record never completes the company check by itself.

GLEIF says a company exists and is active. It says nothing about the applicant, so the check stays pending until an uploaded certificate whose reading
agrees with the claim completes it. A register-verified company (not LEI-only) is unchanged.
"""

from __future__ import annotations

import asyncio
from datetime import UTC, datetime
from types import SimpleNamespace
from typing import Any

import pytest
from zid_platform.modules.onboarding.application import claims
from zid_platform.modules.organization.domain.kyb import KybStatus

NOW = datetime.now(UTC)


async def _no_source(*_a: Any, **_k: Any) -> None:
    return None


def _wire(
    monkeypatch: pytest.MonkeyPatch,
    *,
    reasons: tuple[str, ...],
    status: KybStatus = KybStatus.VERIFIED,
    reading: bool = False,
    review_reason: str | None = None,
) -> None:
    async def case(conn: Any, tenant_id: str, case_id: str, *, now: datetime) -> Any:
        return SimpleNamespace(
            status=status,
            reasons=reasons,
            review_reason=review_reason,
            closed_reason=None,
            closed_at=None,
            submitted_at=NOW,
            requested_by="p1",
            jurisdiction="GB",
            registration_number="00445790",
            legal_name="Acme Widgets Limited",
            expiry_at=None,
        )

    async def no_screening(conn: Any, tenant_id: str, case_id: str, *, now: datetime) -> list[Any]:
        return []

    async def consistent(conn: Any, tenant_id: str, case_id: str) -> bool:
        return reading

    async def identity(conn: Any, principal: str, now: datetime) -> bool:
        return True

    monkeypatch.setattr(claims, "kyb_get_case", case)
    monkeypatch.setattr(claims, "kyb_get_case_source", _no_source)
    monkeypatch.setattr(claims, "case_for_kyb", no_screening)
    monkeypatch.setattr(claims.proof_service, "has_consistent_reading", consistent)
    monkeypatch.setattr(claims, "person_assurance_current", identity)


LEI_ONLY = ("LEI_REFERENCE_ONLY", "LEI_CONFIRMED", "REGISTRY_MATCH_EXACT")


def test_an_lei_only_company_is_not_verified_without_a_certificate(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _wire(monkeypatch, reasons=LEI_ONLY)
    seen = asyncio.run(claims.status(None, "t", "c", NOW))  # type: ignore[arg-type]
    assert seen["checks"]["company"] == "PENDING"
    assert seen["company_basis"] is None
    assert seen["outcome"] != "VERIFIED"


def test_a_consistent_certificate_completes_an_lei_only_company(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _wire(monkeypatch, reasons=LEI_ONLY, reading=True)
    seen = asyncio.run(claims.status(None, "t", "c", NOW))  # type: ignore[arg-type]
    assert seen["checks"]["company"] == "COMPLETED"
    assert seen["company_basis"] == "DOCUMENT_OCR"
    assert seen["outcome"] == "VERIFIED"


def test_a_register_verified_company_is_unchanged(monkeypatch: pytest.MonkeyPatch) -> None:
    _wire(monkeypatch, reasons=("REGISTRY_MATCH_EXACT",))
    seen = asyncio.run(claims.status(None, "t", "c", NOW))  # type: ignore[arg-type]
    assert seen["checks"]["company"] == "COMPLETED" and seen["company_basis"] == "SOURCE"


def test_a_certificate_never_overrides_a_source_that_is_against_the_claim(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _wire(
        monkeypatch,
        reasons=("ENTITY_INACTIVE",),
        status=KybStatus.NEEDS_REVIEW,
        reading=True,
        review_reason="ENTITY_INACTIVE",
    )
    seen = asyncio.run(claims.status(None, "t", "c", NOW))  # type: ignore[arg-type]
    assert seen["checks"]["company"] == "HELD" and seen["outcome"] != "VERIFIED"
