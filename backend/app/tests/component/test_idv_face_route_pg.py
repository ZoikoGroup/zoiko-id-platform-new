"""The face-match route over HTTP on PostgreSQL (WF03; CR-129): a live face against the photograph on an uploaded document, decided by the platform with no reviewer.

It is an owner-acknowledged route that runs no liveness test and does not check the document is genuine, so these tests keep it narrow: it needs the owner's acknowledgement and the
person's agreement, a match is the only thing that approves, a face that cannot be found is a retake, nothing is kept, and the claim it leaves is the lowest grade.
"""

from __future__ import annotations

import base64
from datetime import UTC, datetime
from typing import Any

import pytest
from conftest import ctx  # noqa: F401
from onboarding_fixture import give_role, onboard
from test_idv_media_pg import (  # noqa: F401
    READING,
    app_for,
    entry,
    fake_imaging,
    photo,
    rows,
)
from zid_platform.modules.verification.api.idv_cases import FACE_ROUTE_ACK
from zid_platform.modules.verification.infrastructure import face_lab

SCOPE = "verification:execute verification:read"
CLAIM = "SELECT grade FROM verify.idv_case_claim WHERE case_id = CAST(:c AS uuid)"


def face_entry(threshold: float = 0.4) -> dict[str, Any]:
    return entry(
        result_valid_days=30,
        biometric={
            "lawful_basis": "CONSENT",
            "impact_assessment_ref": "DPIA-GB-FACE-1",
        },  # WF-01 S07: a face comparison only under the market's recorded basis
        alternates=[
            {
                "route_id": "WEB_FACE",
                "may_approve": True,
                "automatic": True,
                "face_match": True,
                "face_threshold": threshold,
            }
        ],
    )


def similarity(
    monkeypatch: pytest.MonkeyPatch, cosine: float | None, *, down: bool = False
) -> None:
    """What the face service answers: a similarity, no face found, or nothing at all."""

    async def compare(probe: bytes, reference: bytes, **_: Any) -> dict[str, Any]:
        if down:
            raise face_lab.FaceLabError("FACE_ENGINE_UNAVAILABLE", 503)
        if cosine is None:
            raise face_lab.FaceLabError("NO_FACE_PROBE", 422)
        return {"cosine": cosine, "score": max(0.0, cosine), "recommended_cosine_threshold": 0.363}

    monkeypatch.setattr(face_lab, "compare", compare)


def run(
    api: Any, who: dict[str, str], *, selfie: bool = True, consent: bool = True
) -> tuple[str, Any]:
    case = api.post(
        "/v1/idv/cases", headers=who, json={"market": "GB", "route": "WEB_FACE"}
    ).json()["case_id"]
    nonce = api.post(f"/v1/idv/cases/{case}/nonce", headers=who).json()["nonce"]
    body: dict[str, Any] = {
        "nonce": nonce,
        "image_base64": base64.b64encode(photo()).decode(),
        "captured_at": datetime.now(UTC).isoformat(),
        "channel": "WEB",
        "consent": consent,
    }
    if selfie:
        body["selfie_base64"] = base64.b64encode(photo()).decode()
    return case, api.post(f"/v1/idv/cases/{case}/document-image", headers=who, json=body)


def test_a_match_is_verified_with_no_reviewer_nothing_kept_and_the_lowest_grade(
    rt_url: str, owner_url: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    similarity(
        monkeypatch, 0.405
    )  # the score a real Aadhaar card and a live photograph gave in the lab
    o = onboard(rt_url)
    me = o.bearer(o.owner, scope=SCOPE)
    with app_for(rt_url, o, face_entry(0.363)) as api:
        api.app.state.idv_face_route_ack = FACE_ROUTE_ACK
        case, done = run(api, me)
        assert done.status_code == 200, done.text
        body = done.json()
        assert body["decision"] == "APPROVED", body
        assert "FACE_CONSENT_GIVEN" in body["reasons"]  # the agreement is on the record
        assert (
            body["face_similarity"] == 0.405 and body["face_threshold"] == 0.363
        )  # the two numbers are shown, so the comparison can be seen working
    assert (
        rows(owner_url, CLAIM, c=case)[0][0] == "FACE_MATCH_NO_LIVENESS"
    )  # and the claim says what was and was not done
    assert (
        rows(
            owner_url,
            "SELECT 1 FROM verify.idv_case_media WHERE case_id = CAST(:c AS uuid)",
            c=case,
        )
        == []
    )  # neither photograph is kept


def test_a_document_with_no_machine_readable_lines_can_still_be_verified(
    rt_url: str, owner_url: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    similarity(monkeypatch, 0.6)
    o = onboard(rt_url)
    me = o.bearer(o.owner, scope=SCOPE)
    READING["printed"] = None  # an Aadhaar card has none
    READING["checks"] = {k: v for k, v in READING["checks"].items() if not k.startswith("MRZ_")} | {
        "MRZ_READABLE": "INCONCLUSIVE"
    }
    with app_for(rt_url, o, face_entry()) as api:
        api.app.state.idv_face_route_ack = FACE_ROUTE_ACK
        case, done = run(api, me)
        assert done.json()["decision"] == "APPROVED", done.json()
    assert rows(owner_url, CLAIM, c=case)[0][0] == "FACE_MATCH_NO_LIVENESS"


def test_a_similarity_below_the_threshold_is_a_retake_never_an_accusation_and_leaves_no_claim(
    rt_url: str, owner_url: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    similarity(monkeypatch, 0.2)
    o = onboard(rt_url)
    me = o.bearer(o.owner, scope=SCOPE)
    with app_for(rt_url, o, face_entry(0.363)) as api:
        api.app.state.idv_face_route_ack = FACE_ROUTE_ACK
        case, done = run(api, me)
        assert (
            done.json()["decision"] == "INDETERMINATE"
            and "FACE_DOES_NOT_MATCH_DOCUMENT_PHOTO" in done.json()["reasons"]
        )
    assert rows(owner_url, CLAIM, c=case) == []


def test_a_face_that_cannot_be_found_is_a_retake(
    rt_url: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    similarity(monkeypatch, None)
    o = onboard(rt_url)
    me = o.bearer(o.owner, scope=SCOPE)
    with app_for(rt_url, o, face_entry()) as api:
        api.app.state.idv_face_route_ack = FACE_ROUTE_ACK
        _, done = run(api, me)
        assert (
            done.json()["decision"] == "INDETERMINATE"
            and "FACE_NOT_FOUND_OR_UNCLEAR" in done.json()["reasons"]
        )
        assert (
            done.json()["face_problem"] == "NO_FACE_PROBE"
        )  # the answer names which photograph had no face


def test_without_the_owners_acknowledgement_the_route_refuses(
    rt_url: str, owner_url: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    similarity(monkeypatch, 0.9)
    o = onboard(rt_url)
    me = o.bearer(o.owner, scope=SCOPE)
    with app_for(rt_url, o, face_entry()) as api:  # the acknowledgement is not set
        case, refused = run(api, me)
        assert (
            refused.status_code == 403
            and refused.json()["error"]["code"] == "FACE_ROUTE_NOT_ENABLED"
        )
    assert rows(owner_url, CLAIM, c=case) == []


def test_without_the_markets_lawful_basis_and_impact_assessment_no_face_is_compared_or_attempt_spent(
    rt_url: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    similarity(monkeypatch, 0.9)
    o = onboard(rt_url)
    me = o.bearer(o.owner, scope=SCOPE)
    no_basis = {**face_entry(), "biometric": {}}
    with app_for(rt_url, o, no_basis) as api:
        api.app.state.idv_face_route_ack = FACE_ROUTE_ACK
        case, refused = run(api, me)
        assert refused.status_code == 409 and refused.json()["error"]["code"] == "BIOMETRICS_OFF"
        assert (
            api.get(f"/v1/idv/cases/{case}", headers=me).json()["attempts"] == {}
        )  # WF-01 Q24: nothing spent


def test_it_needs_the_persons_agreement_and_a_live_photograph(
    rt_url: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    similarity(monkeypatch, 0.9)
    o = onboard(rt_url)
    me = o.bearer(o.owner, scope=SCOPE)
    with app_for(rt_url, o, face_entry()) as api:
        api.app.state.idv_face_route_ack = FACE_ROUTE_ACK
        _, no_consent = run(api, me, consent=False)
        assert (
            no_consent.status_code == 422
            and no_consent.json()["error"]["code"] == "FACE_CONSENT_REQUIRED"
        )
        _, no_photo = run(api, me, selfie=False)
        assert (
            no_photo.status_code == 422
            and no_photo.json()["error"]["code"] == "LIVE_PHOTO_REQUIRED"
        )


def test_an_unavailable_face_service_is_a_retryable_refusal_never_a_decision(
    rt_url: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    similarity(monkeypatch, 0.9, down=True)
    o = onboard(rt_url)
    me = o.bearer(o.owner, scope=SCOPE)
    with app_for(rt_url, o, face_entry()) as api:
        api.app.state.idv_face_route_ack = FACE_ROUTE_ACK
        _, down = run(api, me)
        assert down.status_code == 503 and down.json()["error"]["code"] == "FACE_ENGINE_UNAVAILABLE"


def test_sending_the_same_photograph_again_on_the_same_case_is_a_retry_not_a_replay(
    rt_url: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    o = onboard(rt_url)
    me = o.bearer(o.owner, scope=SCOPE)
    with app_for(rt_url, o, face_entry(0.363)) as api:
        api.app.state.idv_face_route_ack = FACE_ROUTE_ACK
        case = api.post(
            "/v1/idv/cases", headers=me, json={"market": "GB", "route": "WEB_FACE"}
        ).json()["case_id"]

        def send() -> Any:
            nonce = api.post(f"/v1/idv/cases/{case}/nonce", headers=me).json()["nonce"]
            body = {
                "nonce": nonce,
                "image_base64": base64.b64encode(photo()).decode(),
                "selfie_base64": base64.b64encode(photo()).decode(),
                "captured_at": datetime.now(UTC).isoformat(),
                "channel": "WEB",
                "consent": True,
            }
            return api.post(f"/v1/idv/cases/{case}/document-image", headers=me, json=body)

        similarity(monkeypatch, 0.2)
        assert send().json()["decision"] == "INDETERMINATE"
        similarity(monkeypatch, 0.6)
        again = send().json()  # the very same photographs
        assert (
            again["decision"] == "APPROVED" and "CAPTURE_INJECTION_RISK" not in again["reasons"]
        ), again


CARD = "Government of India\nANILKUMAR NAKULURI\nDOB: 14/03/1994\nMale\n7421 5530 9187\nMy Aadhaar, My Identity\nVID 9123 4567 8901 2345"


def with_details(api: Any, who: dict[str, str], details: dict[str, Any]) -> Any:
    case = api.post(
        "/v1/idv/cases", headers=who, json={"market": "GB", "route": "WEB_FACE"}
    ).json()["case_id"]
    nonce = api.post(f"/v1/idv/cases/{case}/nonce", headers=who).json()["nonce"]
    body = {
        "nonce": nonce,
        "image_base64": base64.b64encode(photo()).decode(),
        "selfie_base64": base64.b64encode(photo()).decode(),
        "captured_at": datetime.now(UTC).isoformat(),
        "channel": "WEB",
        "consent": True,
        "details": details,
    }
    return api.post(f"/v1/idv/cases/{case}/document-image", headers=who, json=body)


def test_typed_details_that_are_on_the_document_are_reported_and_a_contradiction_counts_as_a_failed_try(
    rt_url: str, owner_url: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    from zid_platform.modules.verification.api import idv_cases

    async def read_page_text(image: bytes, **_: Any) -> str:
        return CARD

    monkeypatch.setattr(idv_cases, "read_page_text", read_page_text)
    similarity(monkeypatch, 0.5)
    o = onboard(rt_url)
    me = o.bearer(o.owner, scope=SCOPE)
    with app_for(rt_url, o, face_entry(0.363)) as api:
        api.app.state.idv_face_route_ack = FACE_ROUTE_ACK
        good = with_details(
            api,
            me,
            {"name": "Anilkumar Nakuluri", "number": "7421 5530 9187", "birth_date": "1994-03-14"},
        )
        assert good.status_code == 200 and good.json()["decision"] == "APPROVED", good.text
        assert good.json()["details"] == {"name": "MATCH", "number": "MATCH", "birth_date": "MATCH"}
        bad = with_details(api, me, {"name": "Someone Else"})
        # a detail that is not on the photograph is a failed try (it is counted), never an approval
        assert bad.status_code == 200, bad.text
        assert bad.json()["decision"] != "APPROVED"
        assert bad.json()["face_problem"] == "DETAILS_NOT_ON_DOCUMENT"
        assert bad.json()["details_not_found"] == ["name"]
        assert bad.json()["attempts"].get("CAPTURE", 0) >= 1


def test_a_new_case_does_not_reset_a_persons_attempts(
    rt_url: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Attempts are one allowance across a person's face-match cases for 24 hours; otherwise starting again would give three fresh tries every time."""
    similarity(monkeypatch, 0.1)  # never matches
    o = onboard(rt_url)
    me = o.bearer(o.owner, scope=SCOPE)
    with app_for(rt_url, o, face_entry(0.363)) as api:
        api.app.state.idv_face_route_ack = FACE_ROUTE_ACK
        for n in range(3):
            case = api.post("/v1/idv/cases", headers=me, json={"market": "GB", "route": "WEB_FACE"})
            assert case.status_code == 201, (n, case.text)
            nonce = api.post(f"/v1/idv/cases/{case.json()['case_id']}/nonce", headers=me).json()[
                "nonce"
            ]
            body = {
                "nonce": nonce,
                "image_base64": base64.b64encode(photo()).decode(),
                "selfie_base64": base64.b64encode(photo()).decode(),
                "captured_at": datetime.now(UTC).isoformat(),
                "channel": "WEB",
                "consent": True,
            }
            sent = api.post(
                f"/v1/idv/cases/{case.json()['case_id']}/document-image", headers=me, json=body
            )
            assert sent.json()["decision"] == "INDETERMINATE", sent.text
            api.post(f"/v1/idv/cases/{case.json()['case_id']}:abandon", headers=me)  # "start again"
        fourth = api.post("/v1/idv/cases", headers=me, json={"market": "GB", "route": "WEB_FACE"})
        assert (
            fourth.status_code == 429 and fourth.json()["error"]["code"] == "FACE_ATTEMPTS_USED_UP"
        ), fourth.text


def test_the_back_of_a_card_is_kept_with_the_pair_for_review_and_never_otherwise(
    rt_url: str, owner_url: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    similarity(monkeypatch, 0.1)  # never matches, so the last try keeps its photographs
    o = onboard(rt_url)
    me = o.bearer(o.owner, scope=SCOPE)
    held = "SELECT checks->>'kind' FROM verify.idv_case_media WHERE case_id = CAST(:c AS uuid) AND superseded_at IS NULL"
    with app_for(rt_url, o, face_entry(0.363)) as api:
        api.app.state.idv_face_route_ack = FACE_ROUTE_ACK
        case = api.post(
            "/v1/idv/cases", headers=me, json={"market": "GB", "route": "WEB_FACE"}
        ).json()["case_id"]
        for attempt in range(3):
            nonce = api.post(f"/v1/idv/cases/{case}/nonce", headers=me).json()["nonce"]
            sent = api.post(
                f"/v1/idv/cases/{case}/document-image",
                headers=me,
                json={
                    "nonce": nonce,
                    "image_base64": base64.b64encode(photo()).decode(),
                    "back_image_base64": base64.b64encode(photo()).decode(),
                    "selfie_base64": base64.b64encode(photo()).decode(),
                    "captured_at": datetime.now(UTC).isoformat(),
                    "channel": "WEB",
                    "consent": True,
                },
            )
            assert sent.status_code == 200, sent.text
            if attempt < 2:
                assert rows(owner_url, held, c=case) == []  # a try is left: nothing is kept
    assert sorted(r[0] for r in rows(owner_url, held, c=case)) == [
        "document",
        "document_back",
        "selfie",
    ]


def test_a_company_that_keeps_photographs_lets_only_its_administrators_open_them_with_a_reason(
    rt_url: str, owner_url: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("ZID_VERIFY_KEEP_PHOTOS_DAYS", "14")
    similarity(monkeypatch, 0.6)
    # opening a photograph is raw evidence; owners and administrators hold that right (CR-205), and this fixture has to name it
    o = onboard(rt_url, extra_actions=("evidence.object.read",), extra_resources=("idv_case:*",))
    me, colleague = o.bearer(o.owner, scope=SCOPE), o.bearer(o.second, scope=SCOPE)
    with app_for(rt_url, o, face_entry(0.363)) as api:
        api.app.state.idv_face_route_ack = FACE_ROUTE_ACK
        case = api.post(
            "/v1/idv/cases", headers=me, json={"market": "GB", "route": "WEB_FACE"}
        ).json()
        assert case["photos_kept_days"] == 14  # said before anything is photographed
        case = case["case_id"]
        nonce = api.post(f"/v1/idv/cases/{case}/nonce", headers=me).json()["nonce"]
        image = base64.b64encode(photo()).decode()
        done = api.post(
            f"/v1/idv/cases/{case}/document-image",
            headers=me,
            json={
                "nonce": nonce,
                "image_base64": image,
                "back_image_base64": image,
                "selfie_base64": image,
                "captured_at": datetime.now(UTC).isoformat(),
                "channel": "WEB",
                "consent": True,
            },
        )
        assert done.json()["decision"] == "APPROVED", done.json()

        photos = f"/v1/idv/cases/{case}/photos"
        listed = api.get(photos, headers=me).json()
        assert sorted(i["kind"] for i in listed["items"]) == [
            "record_back",
            "record_document",
            "record_selfie",
        ]
        assert listed["opened"] == [] and "image_base64" not in str(listed)
        # these are not the reviewer's photographs: a decided case shows the reviewer none
        assert api.get(f"/v1/idv/cases/{case}/review", headers=me).json()["photo"] == {
            "has_photo": False
        }
        one = f"{photos}/{listed['items'][0]['media_id']}:open"
        why = {"reason": "Checking a complaint about this check"}
        # a colleague who is not an owner or administrator is told there is no such case
        assert api.get(photos, headers=colleague).status_code == 404
        assert api.post(one, headers=colleague, json=why).status_code == 404
        assert api.post(one, headers=me, json={"reason": "short"}).status_code == 422
        got = api.post(one, headers=me, json=why)
        assert got.status_code == 200, got.text
        assert got.json()["image_base64"] and got.headers["cache-control"] == "no-store"
        log = api.get(photos, headers=me).json()["opened"]
        assert [(e["reason"], e["opened_by"]) for e in log] == [(why["reason"], o.owner)]
        give_role(rt_url, o, o.second, "ADMIN")
        assert api.post(one, headers=colleague, json=why).status_code == 200
        assert len(api.get(photos, headers=colleague).json()["opened"]) == 2
