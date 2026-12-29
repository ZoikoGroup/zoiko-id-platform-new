"""A customer's server confirms which decision it applied (Closure and Engineering Addendum A02), over the real database and row-level security."""

from __future__ import annotations

import asyncio
from datetime import UTC, datetime
from typing import Any

import pytest
from conftest import ctx, engine
from test_verify_api_sessions_pg import World, code, uid
from zid_db import tenant_transaction
from zid_platform.modules.verify_api.application import correction_service as corrections
from zid_platform.modules.verify_api.application import unlimited_service
from zid_platform.modules.verify_api.domain.model import PartnerError
from zid_platform.modules.verify_api.ports import operator_scope


def test_a_receipt_closes_only_the_current_revision_and_only_for_the_recipient_it_belongs_to(
    rt_url: str,
    owner_url: str,
) -> None:
    w = World(rt_url)
    try:
        h = w.server()
        other = w.server(name="Other")
        made = w.http.post(
            "/v1/verify-api/sandbox/fixtures/review/sessions",
            headers={**h, "Idempotency-Key": uid()},
            json={},
        ).json()
        sid = made["session"]["session_id"]
        url = f"/v1/verify-api/verification-sessions/{sid}"

        def receipt(
            revision: int, outcome: str = "APPLIED", who: dict[str, str] = h, **extra: Any
        ) -> Any:
            body = {
                "applied_revision": revision,
                "outcome": outcome,
                "applied_at": datetime.now(UTC).isoformat(),
                **extra,
            }
            return w.http.post(f"{url}/application-receipts", headers=who, json=body)

        first = w.http.get(f"{url}/application-state", headers=h).json()
        assert (
            first["expected_revision"] == 1
            and first["application_state"] == "UNKNOWN"
            and first["confirmation_required"] is False
        )

        assert code(receipt(1, who=other)) == "NOT_FOUND"
        assert receipt(7).json()["disposition"] == "FUTURE_REVISION"
        assert (
            receipt(1, event_ref="00000000-0000-4000-8000-000000000000").json()["disposition"]
            == "UNKNOWN_EVENT"
        )
        done = receipt(1).json()
        assert (
            done["disposition"] == "ACCEPTED"
            and done["application_state"] == "APPLIED"
            and done["evidence"] == "PARTNER_ASSERTION"
        )
        assert receipt(1).json()["application_state"] == "APPLIED"

        # the correction reopens the check, and the older receipt does not close it
        assert (
            w.http.post(
                f"/v1/verify-api/sandbox/sessions/{sid}:simulate",
                headers=h,
                json={"outcome": "approved"},
            ).status_code
            == 200
        )
        now = w.http.get(f"{url}/application-state", headers=h).json()
        assert (
            now["expected_revision"] == 2
            and now["confirmed_revision"] == 1
            and now["application_state"] == "UNKNOWN"
        )
        assert receipt(1).json()["application_state"] == "UNKNOWN"
        assert receipt(2).json()["application_state"] == "APPLIED"
    finally:
        w.close()


def test_a_later_decision_either_way_needs_a_new_receipt(
    rt_url: str,
    owner_url: str,
) -> None:
    """A02.4: a superseding decision reopens confirmation, whether it approves or declines. (An appeal of a final result makes a new revision the same way.)"""
    w = World(rt_url)
    try:
        h = w.server()
        for correction in ("declined", "approved"):
            made = w.http.post(
                "/v1/verify-api/sandbox/fixtures/review/sessions",
                headers={**h, "Idempotency-Key": uid()},
                json={},
            ).json()
            sid = made["session"]["session_id"]
            url = f"/v1/verify-api/verification-sessions/{sid}"

            def receipt(revision: int, url: str = url) -> Any:
                body = {
                    "applied_revision": revision,
                    "outcome": "APPLIED",
                    "applied_at": datetime.now(UTC).isoformat(),
                }
                return w.http.post(f"{url}/application-receipts", headers=h, json=body).json()

            assert receipt(1)["application_state"] == "APPLIED"
            w.http.post(
                f"/v1/verify-api/sandbox/sessions/{sid}:simulate",
                headers=h,
                json={"outcome": correction},
            )
            state = w.http.get(f"{url}/application-state", headers=h).json()
            assert (state["expected_revision"], state["application_state"]) == (2, "UNKNOWN")
            assert receipt(2)["application_state"] == "APPLIED"
    finally:
        w.close()


def test_the_operator_work_list_keeps_a_withdrawn_approval_until_someone_says_what_was_done(
    rt_url: str,
    owner_url: str,
) -> None:
    w = World(rt_url)
    operator, tenant = uid(), w.tenant
    try:
        h = w.server()
        made = w.http.post(
            "/v1/verify-api/sandbox/fixtures/review/sessions",
            headers={**h, "Idempotency-Key": uid()},
            json={},
        ).json()
        sid = made["session"]["session_id"]
        w.http.post(
            f"/v1/verify-api/sandbox/sessions/{sid}:simulate",
            headers=h,
            json={"outcome": "declined"},
        )
    finally:
        w.close()

    async def run() -> None:
        async def directory(_: Any) -> list[tuple[str, str]]:
            return [(tenant, "Acme")]

        unlimited_service.configure_directory(directory)
        async with (
            engine(rt_url) as eng,
            tenant_transaction(eng, ctx(tenant)) as c,
            operator_scope(c),
        ):
            listed = await corrections.work_list(c, sandbox=True)
            (item,) = listed["items"]
            assert (item["reference"], item["revision"]) == (sid, 2)
            assert listed["applications"][0]["company"] == "Acme"
            assert (await corrections.work_list(c))["items"] == []  # test checks are left out

            key: dict[str, Any] = {"tenant_id": tenant, "kind": "VERIFY_API", "reference": sid}
            note = "Told the customer, access removed."
            with pytest.raises(PartnerError):  # a screen from before the correction
                await corrections.close(c, revision=1, resolution=note, operator=operator, **key)
            await corrections.close(c, revision=2, resolution=note, operator=operator, **key)
            assert (await corrections.work_list(c, sandbox=True))["items"] == []

            added = await corrections.add(
                c,
                tenant_id=tenant,
                kind="PASS",
                reference="pass-1",
                what="Name corrected",
                operator=operator,
            )
            (item,) = (await corrections.work_list(c))["items"]
            assert (item["kind"], item["revision"]) == ("PASS", 1) and added["revision"] == 1
            await corrections.close(
                c, tenant_id=tenant, kind="PASS", reference="pass-1", revision=1,
                resolution="Holder reissued the pass.", operator=operator,
            )  # fmt: skip
            assert (await corrections.work_list(c))["items"] == []

    try:
        asyncio.run(run())
    finally:
        unlimited_service.configure_directory(None)
