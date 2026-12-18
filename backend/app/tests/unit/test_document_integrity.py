"""The rules for spotting an edited document photograph (CR-196): what stops a capture, what only sends it to a person, and what must do neither."""

from __future__ import annotations

import asyncio
import gzip
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import httpx
import pytest
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding, rsa
from cryptography.x509.oid import NameOID
from zid_platform.modules.verification.application import document_integrity as app
from zid_platform.modules.verification.application.idv_document import DocumentReading
from zid_platform.modules.verification.domain import document_integrity as di
from zid_platform.modules.verification.domain.idv_decision import (
    AlternateRoute,
    Decision,
    FaceMatch,
    Optical,
    Policy,
    Requirement,
    Signals,
    decide,
)
from zid_platform.modules.verification.infrastructure import aadhaar_qr_signature as signer
from zid_platform.modules.verify_api.domain import live as lv


def measured(**over: Any) -> di.Measurements:
    base: dict[str, Any] = {
        "software": (),
        "ai_markers": (),
        "codes": (),
        "ela_outlier_fraction": 0.001,
        "copy_move_matches": 2,
        "screen_peak": 5.0,
    }
    return di.Measurements(**{**base, **over})


# ---- the verdict


def test_nothing_found_is_clean() -> None:
    assert di.assess(measured(), name="Anna Mueller").verdict is di.Verdict.CLEAN


def test_a_file_that_says_a_generator_made_it_is_edited() -> None:
    r = di.assess(measured(ai_markers=("IPTC_TRAINED_ALGORITHMIC_MEDIA",)), name="Anna Mueller")
    assert r.verdict is di.Verdict.EDITED and r.findings == (di.AI_GENERATED,)


@pytest.mark.parametrize(
    "software", ["Adobe Photoshop 25.0 (Windows)", "Canva", "Adobe Photoshop Express"]
)
def test_a_file_saved_by_photoshop_or_canva_is_edited(software: str) -> None:
    r = di.assess(measured(software=(software,)), name="Anna Mueller")
    assert r.verdict is di.Verdict.EDITED and r.findings == (di.DESIGN_EDITOR,)


@pytest.mark.parametrize(
    "software",
    ["GIMP 2.10", "PicsArt", "Snapseed 2.0", "Adobe Photoshop Lightroom Classic 13.0"],
)
def test_an_editors_name_in_the_file_is_a_reason_to_look_and_never_a_refusal(software: str) -> None:
    r = di.assess(measured(software=(software,)), name="Anna Mueller")
    assert r.verdict is di.Verdict.SUSPICIOUS and r.findings == (di.EDITOR_SOFTWARE,)


@pytest.mark.parametrize(
    "software", ["17.4.1", "HDR+ 1.0.345", "Samsung SM-S918B", "MediaTek Camera"]
)
def test_a_phones_own_camera_software_is_not_an_editor(software: str) -> None:
    assert di.assess(measured(software=(software,)), name="A B").verdict is di.Verdict.CLEAN


@pytest.mark.parametrize(
    ("over", "finding"),
    [
        ({"ela_outlier_fraction": 0.2}, di.ELA),
        ({"copy_move_matches": 500}, di.COPY_MOVE),
        ({"screen_peak": 900.0}, di.SCREEN),
    ],
)
def test_pixel_findings_are_only_observed_until_they_are_switched_on(
    over: dict[str, Any], finding: str
) -> None:
    quiet = di.assess(measured(**over), name="Anna Mueller")
    assert quiet.verdict is di.Verdict.CLEAN and quiet.observed == (finding,)
    loud = di.assess(measured(**over), name="Anna Mueller", pixels=True)
    assert loud.verdict is di.Verdict.SUSPICIOUS and loud.findings == (finding,)


def test_a_measurement_that_could_not_be_taken_counts_against_nobody() -> None:
    m = measured(ela_outlier_fraction=None, copy_move_matches=None, screen_peak=None)
    assert di.assess(m, name="Anna", pixels=True).verdict is di.Verdict.CLEAN


def test_a_machine_readable_name_of_somebody_else_is_a_reason_to_look() -> None:
    r = di.assess(measured(), name="Anna Mueller", mrz_name="RAJESH KUMAR")
    assert r.verdict is di.Verdict.SUSPICIOUS and r.findings == (di.MRZ_NAME_DIFFERS,)


@pytest.mark.parametrize(
    ("typed", "found"),
    [
        ("Anna Mueller", "MUELLER ANNA"),
        ("Anil Kumar", "ANILKUMAR"),
        ("José García", "JOSE GARCIA"),
        ("Anna Maria Mueller", "ANNA MUELLER"),
        ("Anna Mueller", "ANNA MUELLEP"),
    ],
)
def test_the_same_name_written_differently_is_the_same_name(typed: str, found: str) -> None:
    assert di.names_agree(typed, found) is True


def test_a_name_with_no_letters_to_compare_is_no_disagreement() -> None:
    assert di.names_agree("Anna", "<<<<") is None


# ---- the sidecar's answer


ANSWER = {
    "format": "JPEG",
    "software": [],
    "ai_markers": [],
    "codes": [],
    "ela_outlier_fraction": None,
    "copy_move_matches": 3,
    "screen_peak": 4.5,
}


def test_the_answer_is_read() -> None:
    m = di.parse_measurements(ANSWER)
    assert m is not None and m.copy_move_matches == 3 and m.ela_outlier_fraction is None


@pytest.mark.parametrize(
    "broken",
    [
        {},
        {**ANSWER, "software": "Photoshop"},
        {**ANSWER, "ai_markers": [1]},
        {**ANSWER, "screen_peak": "high"},
        {**ANSWER, "screen_peak": float("nan")},
        {k: v for k, v in ANSWER.items() if k != "codes"},
    ],
)
def test_an_answer_that_is_not_what_it_should_be_is_never_read_as_clean(
    broken: dict[str, Any],
) -> None:
    assert di.parse_measurements(broken) is None


# ---- the Aadhaar secure QR

KEY = rsa.generate_private_key(public_exponent=65537, key_size=2048)


def qr_text(name: str, *, version: bool = True) -> str:
    fields = [b"3", b"123420190101120000000", name.encode("latin-1"), b"01-01-1990", b"F"]
    if version:
        fields = [b"V2", *fields]
    photo = bytes((i * 7919 + i // 3) % 251 for i in range(1500))  # does not compress away
    signed = b"\xff".join([*fields, photo])
    signature = KEY.sign(signed, padding.PKCS1v15(), hashes.SHA256())
    return str(int.from_bytes(gzip.compress(signed + signature), "big"))


@pytest.mark.parametrize("version", [True, False])
def test_the_name_is_read_out_of_a_secure_qr(version: bool) -> None:
    qr = di.parse_aadhaar_qr(qr_text("Anna Mueller", version=version))
    assert qr is not None and qr.name == "Anna Mueller" and len(qr.signature) == 256


@pytest.mark.parametrize("text", ["https://example.com", "12345", "9" * 900, ""])
def test_any_other_code_is_not_a_secure_qr(text: str) -> None:
    assert di.parse_aadhaar_qr(text) is None


def test_a_signed_qr_naming_somebody_else_is_edited() -> None:
    qr = di.parse_aadhaar_qr(qr_text("Rajesh Kumar"))
    assert qr is not None
    r = di.assess(measured(), name="Anna Mueller", qrs=[(qr, di.Signature.VALID)])
    assert r.verdict is di.Verdict.EDITED and r.findings == (di.QR_NAME_DIFFERS,)


def test_without_the_issuers_certificate_the_same_difference_only_sends_it_to_a_person() -> None:
    qr = di.parse_aadhaar_qr(qr_text("Rajesh Kumar"))
    assert qr is not None
    r = di.assess(measured(), name="Anna Mueller", qrs=[(qr, di.Signature.NOT_CHECKED)])
    assert r.verdict is di.Verdict.SUSPICIOUS


def test_a_signature_that_fails_sends_it_to_a_person_because_a_rotated_certificate_looks_the_same() -> (
    None
):
    qr = di.parse_aadhaar_qr(qr_text("Anna Mueller"))
    assert qr is not None
    r = di.assess(measured(), name="Anna Mueller", qrs=[(qr, di.Signature.INVALID)])
    assert r.verdict is di.Verdict.SUSPICIOUS and r.findings == (di.QR_SIGNATURE_FAILED,)


def test_with_no_name_to_hold_it_to_a_qr_name_is_not_compared() -> None:
    qr = di.parse_aadhaar_qr(qr_text("Rajesh Kumar"))
    assert qr is not None
    r = di.assess(measured(), name=None, qrs=[(qr, di.Signature.VALID)])
    assert r.verdict is di.Verdict.CLEAN


def _certificate(tmp_path: Path, key: rsa.RSAPrivateKey) -> Path:
    who = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "test issuer")])
    now = datetime.now(UTC)
    cert = (
        x509.CertificateBuilder()
        .subject_name(who)
        .issuer_name(who)
        .public_key(key.public_key())
        .serial_number(1)
        .not_valid_before(now - timedelta(days=1))
        .not_valid_after(now + timedelta(days=1))
        .sign(key, hashes.SHA256())
    )
    path = tmp_path / "issuer.pem"
    path.write_bytes(cert.public_bytes(serialization.Encoding.PEM))
    return path


def test_the_signature_is_checked_against_the_configured_certificate(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    qr = di.parse_aadhaar_qr(qr_text("Anna Mueller"))
    assert qr is not None
    monkeypatch.delenv("ZID_AADHAAR_QR_CERT", raising=False)
    assert signer.verify(qr) is di.Signature.NOT_CHECKED
    monkeypatch.setenv("ZID_AADHAAR_QR_CERT", str(_certificate(tmp_path, KEY)))
    assert signer.verify(qr) is di.Signature.VALID
    other = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    monkeypatch.setenv("ZID_AADHAAR_QR_CERT", str(_certificate(tmp_path, other)))
    assert signer.verify(qr) is di.Signature.INVALID
    monkeypatch.setenv("ZID_AADHAAR_QR_CERT", str(tmp_path / "missing.pem"))
    assert signer.verify(qr) is di.Signature.NOT_CHECKED


# ---- the three modes


READING = DocumentReading({}, None, ())


def run(
    monkeypatch: pytest.MonkeyPatch, mode: str | None, status: int, body: dict[str, Any]
) -> tuple[di.Report | None, int]:
    calls = 0

    def answer(_: httpx.Request) -> httpx.Response:
        nonlocal calls
        calls += 1
        return httpx.Response(status, json=body)

    monkeypatch.setenv("ZID_OCR_URL", "http://ocr.test")
    if mode is None:
        monkeypatch.delenv("ZID_VERIFY_DOC_INTEGRITY", raising=False)
    else:
        monkeypatch.setenv("ZID_VERIFY_DOC_INTEGRITY", mode)
    report = asyncio.run(
        app.check(
            b"\xff\xd8\xffx",
            name="Anna Mueller",
            reading=READING,
            case_id="c1",
            transport=httpx.MockTransport(answer),
        )
    )
    return report, calls


AI = {**ANSWER, "ai_markers": ["GENERATOR_NAME"]}


@pytest.mark.parametrize("mode", [None, "off", "", "yes-please"])
def test_it_is_off_unless_switched_on(monkeypatch: pytest.MonkeyPatch, mode: str | None) -> None:
    assert run(monkeypatch, mode, 200, AI) == (None, 0)


def test_shadow_measures_and_changes_nothing(monkeypatch: pytest.MonkeyPatch) -> None:
    assert run(monkeypatch, "shadow", 200, AI) == (None, 1)
    assert run(monkeypatch, "shadow", 500, {}) == (None, 1)


def test_enforce_returns_the_verdict(monkeypatch: pytest.MonkeyPatch) -> None:
    report, _ = run(monkeypatch, "enforce", 200, AI)
    assert report is not None and report.verdict is di.Verdict.EDITED


@pytest.mark.parametrize(("status", "body"), [(500, {}), (200, {"nonsense": True})])
def test_enforce_never_lets_a_check_that_could_not_run_count_as_clean(
    monkeypatch: pytest.MonkeyPatch, status: int, body: dict[str, Any]
) -> None:
    report, _ = run(monkeypatch, "enforce", status, body)
    assert report is not None
    assert report.verdict is di.Verdict.SUSPICIOUS and report.findings == (di.UNAVAILABLE,)


# ---- what the flag does to the decision

FACE = AlternateRoute("WEB_FACE", True, 0, True, True, 0.4)
POLICY = Policy(
    version="t1",
    chip=Requirement.NOT_USED,
    face=Requirement.NOT_USED,
    clone_check=Requirement.NOT_USED,
    capture_integrity=Requirement.NOT_USED,
    expired_document="REFUSE",
    alternates=(FACE,),
)


def signals(**over: Any) -> Signals:
    base: dict[str, Any] = {
        "route": "WEB_FACE",
        "optical": Optical.PASS,
        "face": FaceMatch.MATCH,
        "reference_source": "OPTICAL",
        "web_only_capture": True,
        "document_review": True,
    }
    return Signals(**{**base, **over})


def test_a_flagged_document_with_a_matching_face_is_not_approved() -> None:
    r = decide(signals(), POLICY)
    assert r.decision is Decision.REVIEW_REQUIRED and r.reasons == ("DOCUMENT_INTEGRITY_REVIEW",)
    assert lv.held_for_document(r.decision.value, r.reasons)


def test_a_flag_does_not_turn_a_retake_into_a_review() -> None:
    r = decide(signals(face=FaceMatch.NON_MATCH), POLICY)
    assert r.decision is Decision.INDETERMINATE and "DOCUMENT_INTEGRITY_REVIEW" not in r.reasons


def test_a_flag_does_not_soften_a_rejection() -> None:
    assert decide(signals(document_expired=True), POLICY).decision is Decision.REJECTED


def test_an_expired_document_ends_the_check_without_blaming_the_tries() -> None:
    out = lv.outcome_of("REJECTED", ["DOCUMENT_EXPIRED"], attempts_left=2, closed=True)
    assert out == lv.LiveOutcome(lv.Result.INCONCLUSIVE, ("DOCUMENT_EXPIRED",))
