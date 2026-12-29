"""CR-188: the identity wizard's saved progress holds the screen, document type and country only, belongs to one person, and can be forgotten."""

from __future__ import annotations

from conftest import ctx  # noqa: F401
from onboarding_fixture import onboard
from test_idv_auto_route_pg import GOOD, PRINTED, auto_entry  # noqa: F401
from test_idv_media_pg import app_for, rows

SCOPE = "verification:execute verification:read"


def test_progress_is_saved_read_replaced_and_forgotten(rt_url: str, owner_url: str) -> None:
    o = onboard(rt_url)
    me = o.bearer(o.owner, scope=SCOPE)
    with app_for(rt_url, o, auto_entry()) as api:
        assert api.get("/v1/idv/progress", headers=me).json() == {
            "saved": False,
            "photos_kept_days": 0,
        }
        put = api.put(
            "/v1/idv/progress",
            headers=me,
            json={"step": "DOCUMENT", "doc_type": "PASSPORT", "country": "gb"},
        )
        assert put.status_code == 200, put.text
        got = api.get("/v1/idv/progress", headers=me).json()
        assert (
            got["saved"]
            and got["step"] == "DOCUMENT"
            and got["doc_type"] == "PASSPORT"
            and got["country"] == "GB"
        )
        api.put("/v1/idv/progress", headers=me, json={"step": "SELFIE"})
        assert api.get("/v1/idv/progress", headers=me).json()["step"] == "SELFIE"
        assert len(rows(owner_url, "SELECT 1 FROM verify.idv_wizard_progress")) == 1

        # nothing personal can be sent
        for bad in (
            {"step": "DETAILS", "given": "Ada"},
            {"step": "NOPE"},
            {"step": "DOCUMENT", "country": "GBR"},
        ):
            assert api.put("/v1/idv/progress", headers=me, json=bad).status_code == 422, bad

        assert api.delete("/v1/idv/progress", headers=me).status_code == 204
        assert api.get("/v1/idv/progress", headers=me).json() == {
            "saved": False,
            "photos_kept_days": 0,
        }
