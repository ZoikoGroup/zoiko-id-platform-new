from __future__ import annotations

from datetime import UTC, datetime, timedelta

from zid_platform.modules.credential.domain import inventory as inv

NOW = datetime(2026, 12, 2, 14, 30, tzinfo=UTC)
ISSUER = "https://issuer.example.test"


def _row(
    n: int,
    *,
    ctype: str = "PersonIdentity",
    status: str = "VALID",
    issuer: str = ISSUER,
    days: int | None = 30,
) -> dict:
    return {
        "credential_id": f"{n:08d}-0000-0000-0000-000000000000",
        "configuration_id": None,
        "credential_type": ctype,
        "format": "SD_JWT_VC",
        "issuer_identifier": issuer,
        "subject_principal_id": "11111111-1111-1111-1111-111111111111",
        "status": status,
        "issued_at": (NOW - timedelta(days=1)).isoformat(),
        "expires_at": (NOW + timedelta(days=days)).isoformat() if days is not None else None,
    }


def _trust(
    types: list[str], *, status: str = "ACTIVE", days: int = 90, issuer: str = ISSUER
) -> dict:
    return {
        "issuer_identifier": issuer,
        "credential_types": types,
        "status": status,
        "valid_to": (NOW + timedelta(days=days)).isoformat(),
    }


def test_opaque_ref_hides_the_identifier() -> None:
    ref = inv.opaque_ref("0a1b2c3d-4e5f-6789-abcd-ef0123456789")
    assert ref == "cred_0a1b2c3d4e5f"
    assert "-" not in ref


def test_claim_category() -> None:
    assert inv.claim_category("PersonIdentity") == "Identity"
    assert inv.claim_category("DirectorMandate") == "Authority"
    assert inv.claim_category("ProfessionalLicence") == "Qualification"
    assert inv.claim_category("Loyalty") == "Other"


def test_valid_is_not_sufficient_without_a_resolved_issuer() -> None:
    items = inv.build(
        [_row(1), _row(2, ctype="DirectorMandate", issuer="https://unknown.test")],
        [_trust(["PersonIdentity"])],
        NOW,
    )
    assert [(i["state"], i["reasons"]) for i in items] == [
        ("ACTIVE", []),
        ("ATTENTION", ["SOURCE_UNRESOLVED"]),
    ]
    assert items[1]["issuer_label"] is None
    assert items[0]["issuer_label"] == "issuer.example.test"


def test_issuer_trust_that_does_not_cover_the_type_needs_attention() -> None:
    [item] = inv.build([_row(1)], [_trust(["Other"])], NOW)
    assert item["state"] == "ATTENTION"
    assert item["reasons"] == ["TYPE_NOT_COVERED_BY_ISSUER_TRUST"]


def test_expired_trust_record_does_not_resolve() -> None:
    [item] = inv.build([_row(1)], [_trust(["PersonIdentity"], days=-1)], NOW)
    assert item["source_resolved"] is False


def test_status_mapping_and_expiry() -> None:
    items = inv.build(
        [
            _row(1, status="SUSPENDED"),
            _row(2, status="REVOKED"),
            _row(3, days=-1),
            _row(4, status="UNKNOWN"),
        ],
        [_trust(["PersonIdentity"])],
        NOW,
    )
    assert [i["state"] for i in items] == ["SUSPENDED", "REVOKED", "EXPIRED", "ATTENTION"]


def test_summary_filter_and_facets() -> None:
    items = inv.build(
        [_row(1), _row(2, ctype="DirectorMandate"), _row(3, status="REVOKED")],
        [_trust(["PersonIdentity", "DirectorMandate"])],
        NOW,
    )
    s = inv.summarize(items, NOW)
    assert (s["active"], s["attention"], s["total"], s["by_state"]["REVOKED"]) == (2, 0, 3, 1)
    assert [i["credential_ref"] for i in inv.filter_items(items, q="CRED_000000010000")] == [
        "cred_000000010000"
    ]
    assert len(inv.filter_items(items, claim="Authority")) == 1
    assert len(inv.filter_items(items, state="REVOKED")) == 1
    assert inv.facets(items)["claims"] == ["Authority", "Identity"]


def test_sufficiency_lists_every_check() -> None:
    [item] = inv.build([_row(1, issuer="https://unknown.test")], [], NOW)
    checks = {c["check"]: c["ok"] for c in inv.sufficiency(item, NOW)}
    assert checks == {"status_list": True, "not_expired": True, "issuer_resolved": False}
