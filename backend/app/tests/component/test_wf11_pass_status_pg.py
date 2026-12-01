"""ZID-CP-WF11 PASS+08 over HTTP on PostgreSQL: a holder can suspend but never revoke or reinstate; a local deletion is not a revocation; a Pass
whose source proofing no longer stands is suspended by the sweep, and the public status list shows only the bit (05.10; QA-PASS-032, 035, 040)."""

from __future__ import annotations

import asyncio
import uuid
from datetime import UTC, datetime

from conftest import engine
from onboarding_fixture import onboard
from test_idv_auto_route_pg import auto_entry
from test_idv_media_pg import app_for, fake_imaging, rows  # noqa: F401
from test_wf11_pass_verify_pg import mint
from zid_crypto import LocalSigner
from zid_platform.modules.credential.application.pass_status import dependency_sweep


def sweep(owner_url: str) -> dict[str, int]:
    async def run() -> dict[str, int]:
        async with engine(owner_url) as eng, eng.begin() as c:
            return await dependency_sweep(c, datetime.now(UTC))

    return asyncio.run(run())


def test_holder_requests_and_the_dependency_sweep_keep_status_honest(
    rt_url: str, owner_url: str
) -> None:
    o = onboard(rt_url)
    me = o.bearer(o.second, scope="pass:credential.action pass:credentials.read")
    with app_for(rt_url, o, auto_entry()) as api:
        a = mint(api, rt_url, o.tenant, o.second, LocalSigner("w1"))["credential_id"]
        b = mint(api, rt_url, o.tenant, o.second, LocalSigner("w2"))["credential_id"]
        act = lambda c, action, h=me: api.post(
            "/v1/pass/credential-actions", headers=h, json={"credential_id": c, "action": action}
        )
        assert (
            act(a, "REVOKE").status_code == 422 and act(a, "REINSTATE").status_code == 422
        )  # never the holder's to do
        assert (
            act(a, "REQUEST_SUSPEND", o.bearer(o.owner, scope="pass:credential.action")).status_code
            == 404
        )  # not theirs
        gone = act(a, "DELETED_LOCALLY").json()
        assert (
            gone["issuer_status"] == "VALID" and "not a revocation" in gone["note"]
        )  # QA-PASS-035
        s = act(a, "REQUEST_SUSPEND").json()
        assert s["issuer_status"] == "SUSPENDED" and [h["kind"] for h in s["history"]] == [
            "HOLDER_DELETED_LOCAL",
            "HOLDER_REQUEST_SUSPEND",
        ]
        inv = {
            i["credential_id"]: i["status"]
            for i in api.get("/v1/pass/credentials", headers=me).json()["items"]
        }
        assert inv[a] == "SUSPENDED" and inv[b] == "VALID"

        # the minted credentials cite no real proofing case: the sweep suspends the one still VALID
        out = sweep(owner_url)
        assert out["suspended"] >= 1
        assert (
            rows(
                owner_url,
                "SELECT status FROM cred.credential_record WHERE credential_id = CAST(:c AS uuid)",
                c=b,
            )[0][0]
            == "SUSPENDED"
        )
        assert rows(
            owner_url,
            "SELECT kind, actor FROM cred.pass_status_event WHERE credential_id = CAST(:c AS uuid)",
            c=b,
        )[0] == ("SOURCE_CHANGED_SUSPEND", "system:pass_dependencies")
        ref = rows(
            owner_url,
            "SELECT status_ref FROM cred.credential_record WHERE credential_id = CAST(:c AS uuid)",
            c=b,
        )[0][0]
        token = api.get("/credentials/status-lists/" + ref.rsplit("/", 1)[-1]).text
        assert (
            o.second not in token
            and "SOURCE_CHANGED" not in token
            and str(uuid.UUID(b)) not in token
        )  # QA-PASS-040: only bits
