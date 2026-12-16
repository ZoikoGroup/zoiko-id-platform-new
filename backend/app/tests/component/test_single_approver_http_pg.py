"""Governed mode with one operator, end to end over the API (CR-195).

One registered operator holds the REQUESTER, APPROVER and REVIEWER roles. The cell runs governed mode with ZID_OPERATOR_SINGLE_APPROVER on.
Through the real routes, gate and database that one operator requests, approves, activates and revokes a capability that normally needs two
approvers, uses break-glass and reviews it, and sees their own items in the lists. The customer's lockbox is never skipped: break-glass on a
capability that reads customer data is refused, and ordinary access to customer data still waits for the customer's own approval."""

from __future__ import annotations

import asyncio
import uuid
from collections.abc import Iterator
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from admin_fixture import make_admin
from conftest import ctx, engine
from fastapi.testclient import TestClient
from sqlalchemy import text
from zid_crypto import KeyRing, LocalSigner
from zid_db import tenant_transaction
from zid_platform import single_operator
from zid_platform.main import create_app
from zid_platform.modules.operator_access.application import service
from zid_platform.modules.operator_access.domain.model import OperatorRole
from zid_platform.modules.principal.domain.principal import (
    Principal,
    PrincipalStatus,
    PrincipalType,
)
from zid_platform.modules.principal.infrastructure.principal_store import (
    create_principal,
    load_principal,
)
from zid_platform.modules.session.domain.oauth import OAuthClient
from zid_platform.modules.session.domain.session import Session, SessionStatus
from zid_platform.modules.session.infrastructure.oauth_store import create_client
from zid_platform.modules.session.infrastructure.session_store import create_session
from zid_platform.modules.session.ports import issue_access_token
from zid_platform.settings import Settings

ISS, AUD = "https://id.zoiko.test", "https://api.zoiko.test"


def uid() -> str:
    return str(uuid.uuid4())


def client(cid: str, tenant: str) -> OAuthClient:
    return OAuthClient(
        cid,
        tenant,
        "PUBLIC",
        "STANDARD",
        ("https://op.example/cb",),
        frozenset({"authorization_code"}),
        frozenset({"openid"}),
        (AUD,),
        "none",
        False,
        "ACTIVE",
        first_party=True,
    )


@pytest.fixture(autouse=True)
def _reset() -> Iterator[None]:
    service.configure_direct_mode(False)
    yield
    service.configure_direct_mode(False)


def test_one_operator_runs_governed_mode_end_to_end_and_the_customers_consent_stays_mandatory(
    rt_url: str, owner_url: str
) -> None:
    op_tenant, customer, solo, cust_admin = uid(), uid(), uid(), uid()
    ring = KeyRing(LocalSigner("issuer-solo"))
    OPERATOR_CLIENT, CUST_WEB = f"zoiko-operator-{uid()[:8]}", f"web-cust-{uid()[:8]}"
    sessions: dict[str, tuple[str, str]] = {}

    async def session_for(c: Any, tenant: str, p: str) -> None:
        principal, _ = await load_principal(c, p)
        sid, now = uid(), datetime.now(UTC)
        await create_session(
            c,
            Session(
                sid,
                tenant,
                p,
                now - timedelta(seconds=5),
                "native:webauthn",
                2,
                principal.security_revision,
                1,
                SessionStatus.ACTIVE,
                now + timedelta(hours=1),
                now,
            ),
        )
        sessions[p] = (tenant, sid)

    async def seed() -> None:
        async with engine(rt_url) as eng:
            async with tenant_transaction(eng, ctx(op_tenant)) as c:
                await create_client(c, client(OPERATOR_CLIENT, op_tenant))
                await create_principal(
                    c,
                    Principal(solo, op_tenant, PrincipalType.HUMAN, PrincipalStatus.ACTIVE, "uk-1"),
                )
                await session_for(c, op_tenant, solo)
                await service.register_operator(
                    c,
                    tenant_id=op_tenant,
                    principal_id=solo,
                    jurisdiction="GB",
                    roles=frozenset(
                        {OperatorRole.REQUESTER, OperatorRole.APPROVER, OperatorRole.REVIEWER}
                    ),
                    now=datetime.now(UTC),
                )
            async with tenant_transaction(eng, ctx(customer)) as c:
                await create_client(c, client(CUST_WEB, customer))
                await create_principal(
                    c,
                    Principal(
                        cust_admin, customer, PrincipalType.HUMAN, PrincipalStatus.ACTIVE, "uk-1"
                    ),
                )
                await session_for(c, customer, cust_admin)
                await make_admin(
                    c,
                    customer,
                    cust_admin,
                    ["operator.lockbox.approve", "operator.access_policy.manage"],
                    ["lockbox_request:*", "operator_access_policy"],
                )

    asyncio.run(seed())
    app = create_app(
        Settings(
            database_url=rt_url,
            token_issuer=ISS,
            token_audience=AUD,
            public_base_url=AUD,
            environment="test",
            cell_id="uk-1",
            operator_tenant_id=op_tenant,
            operator_client_ids=(OPERATOR_CLIENT,),
            operator_single_approver=True,
        ),
        keyring=ring,
    )

    def bearer(p: str, cid: str) -> dict[str, str]:
        tenant, sid = sessions[p]
        now = datetime.now(UTC)
        tok = issue_access_token(
            ring,
            issuer=ISS,
            audience=AUD,
            subject=p,
            tenant_id=tenant,
            client_id=cid,
            now=now,
            session_id=sid,
            auth_time=now - timedelta(seconds=5),
        )
        return {"Authorization": f"Bearer {tok}"}

    me, cust = bearer(solo, OPERATOR_CLIENT), bearer(cust_admin, CUST_WEB)

    def access(capability: str, **kw: Any) -> dict[str, Any]:
        return {
            "capability": capability,
            "case_ref": "INC-2001",
            "reason": "one operator runs governed mode",
            "target_tenant_id": None,
            "resource_scope": "scope:*",
            "duration_minutes": 30,
            **kw,
        }

    with TestClient(app) as api:
        # the cell says how it runs; start-up wiring from the setting
        caps = api.get("/operator/capabilities", headers=me).json()
        assert caps["mode"] == "governed" and caps["single_approver"] is True
        assert single_operator.enabled() and not service.direct_mode(), (
            "governed: access is still requested, not held"
        )

        # --- a capability that normally needs two approvers: request, approve, activate, revoke --------------------------------
        r = api.post("/operator/access-requests", json=access("key.admin"), headers=me)
        assert r.status_code == 201, r.text
        g = r.json()
        assert g["required_approvals"] == 1 and g["state"] == "REQUESTED"
        gid = g["jit_grant_id"]
        pending = api.get("/operator/access-requests?view=pending", headers=me).json()["items"]
        assert gid in [i["jit_grant_id"] for i in pending], (
            "the operator sees their own request in the approval queue"
        )
        r = api.post(f"/operator/access-requests/{gid}:approve", headers=me)
        assert r.status_code == 200 and r.json()["state"] == "APPROVED", r.text
        r = api.post(f"/operator/access-requests/{gid}:activate", headers=me)
        assert r.status_code == 200 and r.json()["state"] == "ACTIVE", r.text
        active = api.get("/operator/access-requests?view=mine&state=ACTIVE", headers=me).json()[
            "items"
        ]
        assert gid in [i["jit_grant_id"] for i in active]

        # powers that must never be concentrated still cannot be: key admin and security policy in one account
        r = api.post(
            "/operator/break-glass",
            json=access("security.policy", reason="credential stuffing on login"),
            headers=me,
        )
        assert r.status_code == 403 and r.json()["error"]["code"] == "OPERATOR_SOD_CONFLICT", r.text
        r = api.post(f"/operator/access-requests/{gid}:revoke", json={"reason": "done"}, headers=me)
        assert r.status_code == 200, r.text

        # --- break-glass, then the review by the same operator ------------------------------------------------------------
        r = api.post(
            "/operator/break-glass",
            json=access("security.policy", reason="credential stuffing on login"),
            headers=me,
        )
        assert r.status_code == 201, r.text
        bg = r.json()
        assert bg["state"] == "ACTIVE" and bg["break_glass"] and bg["evidence_class"] == "E3"
        reviews = api.get("/operator/reviews", headers=me).json()["items"]
        assert bg["review_id"] in [i["review_id"] for i in reviews], (
            "the operator sees the review of their own break-glass"
        )
        r = api.post(
            f"/operator/reviews/{bg['review_id']}:complete",
            json={"outcome": "JUSTIFIED", "notes": "attack confirmed"},
            headers=me,
        )
        assert r.status_code == 200 and r.json()["state"] != "REVIEW_PENDING", r.text

        # --- the customer's consent is never skipped ----------------------------------------------------------------------
        r = api.put(
            "/v1/operator-access-policy",
            json={"lockbox_required": True, "allowed_operator_jurisdictions": ["GB"]},
            headers=cust,
        )
        assert r.status_code == 200, r.text
        data_read = access(
            "tenant.data.read", target_tenant_id=customer, resource_scope="principal:*"
        )
        r = api.post("/operator/break-glass", json=data_read, headers=me)
        assert (
            r.status_code == 403 and r.json()["error"]["code"] == "BREAK_GLASS_LOCKBOX_REQUIRED"
        ), r.text
        r = api.post("/operator/access-requests", json=data_read, headers=me)
        assert r.status_code == 201 and r.json()["lockbox_required"], r.text
        did = r.json()["jit_grant_id"]
        assert api.post(f"/operator/access-requests/{did}:approve", headers=me).status_code == 200
        r = api.post(f"/operator/access-requests/{did}:activate", headers=me)
        assert r.status_code == 403 and r.json()["error"]["code"] == "LOCKBOX_APPROVAL_REQUIRED", (
            "approving it themselves is not the customer's consent"
        )
        lb = api.get("/v1/lockbox-requests", headers=cust).json()["items"][0]["lockbox_request_id"]
        assert (
            api.post(
                f"/v1/lockbox-requests/{lb}:approve", json={"reason": "ok"}, headers=cust
            ).status_code
            == 200
        )
        r = api.post(f"/operator/access-requests/{did}:activate", headers=me)
        assert r.status_code == 200 and r.json()["state"] == "ACTIVE", r.text

    # --- every step is on the record, under the real operator --------------------------------------------------------------
    async def audit() -> dict[str, list[Any]]:
        async with engine(owner_url) as eng, eng.begin() as c:
            rows = (
                await c.execute(
                    text(
                        "SELECT event_type, actor_handle, body::text AS body FROM evidence.audit_record WHERE tenant_id IS NULL"
                    )
                )
            ).all()
        out: dict[str, list[Any]] = {}
        for r in rows:
            out.setdefault(r.event_type, []).append(r)
        return out

    seen = asyncio.run(audit())
    assert {
        "operator_access.requested",
        "operator_access.approval.recorded",
        "operator_access.approved",
        "operator_access.activated",
        "operator_access.break_glass.activated",
        "operator_access.review.completed",
    } <= set(seen)
    # the audit table is shared with every other test in the run: look only at this test's two requests
    mine = [gid, did]
    recorded = [
        r for r in seen["operator_access.approval.recorded"] if any(i in r.body for i in mine)
    ]
    requested = [r for r in seen["operator_access.requested"] if any(i in r.body for i in mine)]
    assert recorded and requested, "this test's own events are on the record"
    assert all("self_approved" in r.body and "true" in r.body for r in recorded), (
        "an approval of one's own request is marked as such"
    )
    assert all(r.actor_handle for r in recorded), "the approval names the person who took it"
    assert {r.actor_handle for r in recorded} == {r.actor_handle for r in requested}, (
        "the same real operator took every step"
    )
