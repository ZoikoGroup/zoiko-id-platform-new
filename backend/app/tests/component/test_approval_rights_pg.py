"""CR-195 approval rights, against PostgreSQL with real tokens and the real policy decision point.

What these hold: a member approves nothing until an Owner gives them the right; the right has a limit and an end, so a member cannot approve a bill above it; nobody gives approval rights to
themselves, to someone who is not an active member, or without being an Owner; a member cannot hand the right on; taking it back stops the next approval at once; giving again replaces
the earlier right instead of adding to it. Nothing here moves money.
"""

from __future__ import annotations

import asyncio
import uuid
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from typing import Any

import pytest
from admin_fixture import give_tenant_role, make_admin
from conftest import CELL as CELL_ID
from conftest import ctx, engine
from fastapi.testclient import TestClient
from zid_crypto import KeyRing, LocalSigner
from zid_db import tenant_transaction
from zid_platform.main import create_app
from zid_platform.modules.authority.ports import GrantStatus, load_grants_for_grantee
from zid_platform.modules.onboarding.ports import seed_administrator_grant
from zid_platform.modules.principal.domain.principal import (
    Principal,
    PrincipalStatus,
    PrincipalType,
)
from zid_platform.modules.principal.infrastructure.principal_store import (
    create_principal,
    load_principal,
)
from zid_platform.modules.session.domain.session import Session, SessionStatus
from zid_platform.modules.session.infrastructure.session_store import create_session
from zid_platform.modules.session.ports import issue_access_token
from zid_platform.modules.tenant.application.lifecycle import revoke_member
from zid_platform.modules.tenant.domain.approval_rights import (
    ApprovalRightsError,
    Cover,
    check_request,
    is_approval_rights,
    limit_problem,
)
from zid_platform.modules.tenant.domain.lifecycle import Role, RoleOrigin, RoleStatus
from zid_platform.modules.tenant.infrastructure import tenant_store
from zid_platform.protected import catalog
from zid_platform.settings import Settings

ISS, AUD = "https://id.zoiko.test", "https://api.zoiko.test"
OWNER_ACTIONS = [
    "payables.read", "payables.bill.create", "payables.bill.manage", "payables.policy.manage", "invoice.approve", "purchase.approve",
    "payment.prepare", "payment.release", "authority.grant.delegate", "authority.grant.read",
]  # fmt: skip
SCOPE = ["invoice:*", "payables:*", "purchase:*", "payment:*", "authority_grant:*"]
RIGHTS = "/v1/tenant/approval-rights"
GIVE = {"kinds": ["BILLS"], "amount": "500", "currency": "EUR", "days": 30}


def uid() -> str:
    return str(uuid.uuid4())


# ---------------------------------------------------------------- the rules, with no database


def request(**over: Any) -> dict[str, Any]:
    base: dict[str, Any] = {
        "actor_person": "alice", "grantee_person": "bob", "grantee_is_member": True, "grantee_is_owner": False,
        "kinds": ["BILLS"], "amount": "500", "currency": "eur", "days": None,
    }  # fmt: skip
    return {**base, **over}


def test_a_valid_request_names_the_action_the_limit_and_a_default_term() -> None:
    c = check_request(**request())
    assert (
        c.actions == ("invoice.approve",)
        and str(c.amount) == "500.00"
        and c.currency == "EUR"
        and c.days == 90
    )


@pytest.mark.parametrize(
    ("over", "code"),
    [
        ({"grantee_person": "alice"}, "APPROVAL_SELF_GRANT"),
        ({"grantee_is_member": False}, "APPROVAL_GRANTEE_NOT_MEMBER"),
        ({"grantee_is_owner": True}, "APPROVAL_GRANTEE_IS_OWNER"),
        ({"kinds": []}, "APPROVAL_KIND_REQUIRED"),
        ({"kinds": ["ROLES"]}, "APPROVAL_KIND_UNKNOWN"),
        ({"amount": "0"}, "APPROVAL_LIMIT_INVALID"),
        ({"amount": "-5"}, "APPROVAL_LIMIT_INVALID"),
        ({"amount": "lots"}, "APPROVAL_LIMIT_INVALID"),
        ({"amount": "NaN"}, "APPROVAL_LIMIT_INVALID"),
        ({"currency": "E1R"}, "APPROVAL_CURRENCY_INVALID"),
        ({"days": 0}, "APPROVAL_TERM_INVALID"),
        ({"days": 400}, "APPROVAL_TERM_INVALID"),
    ],
)
def test_what_may_not_be_given(over: dict[str, Any], code: str) -> None:
    with pytest.raises(ApprovalRightsError) as e:
        check_request(**request(**over))
    assert e.value.code == code


def test_only_a_child_grant_of_approval_actions_is_an_approval_right() -> None:
    assert is_approval_rights(["invoice.approve", "payment.release"], has_parent=True)
    assert not is_approval_rights(["invoice.approve"], has_parent=False)  # an Owner's own grant
    assert not is_approval_rights(
        ["invoice.approve", "tenant.member.manage"], has_parent=True
    )  # administration is never part of it
    assert not is_approval_rights(None, has_parent=True)  # every action: an Owner's, not this


def test_the_limit_is_the_widest_in_the_same_currency_and_a_grant_without_one_allows_any_amount() -> (
    None
):
    eur = Cover(Decimal(500), "EUR")
    assert limit_problem([eur], Decimal(500), "EUR") is None
    assert limit_problem([eur], Decimal("500.01"), "EUR") == "APPROVAL_LIMIT_EXCEEDED"
    assert limit_problem([eur], Decimal(1), "GBP") == "APPROVAL_LIMIT_CURRENCY"
    assert limit_problem([eur, Cover(Decimal(2000), "EUR")], Decimal(1500), "EUR") is None
    assert limit_problem([eur, Cover(None, None)], Decimal(99999), "EUR") is None
    assert (
        limit_problem([], Decimal(99999), "EUR") is None
    )  # nothing to limit: the decision point decides


# ---------------------------------------------------------------- through the API


def test_an_owner_lets_a_member_approve_bills_up_to_a_limit(rt_url: str, owner_url: str) -> None:
    tenant, alice, bob, carol, dave = (uid() for _ in range(5))
    ring = KeyRing(LocalSigner("issuer-approval-rights"))

    async def seed() -> dict[str, str]:
        now = datetime.now(UTC)
        async with engine(rt_url) as eng, tenant_transaction(eng, ctx(tenant)) as c:
            for p in (alice, bob, carol, dave):
                await create_principal(
                    c, Principal(p, tenant, PrincipalType.HUMAN, PrincipalStatus.ACTIVE, "uk-1")
                )
            await make_admin(c, tenant, [alice], OWNER_ACTIONS, SCOPE, delegable=True)
            await give_tenant_role(c, tenant, bob, "MEMBER")  # also makes the tenant record
            await give_tenant_role(c, tenant, carol, "MEMBER")
            await tenant_store.insert_role(
                c, tenant_id=tenant, principal_id=alice, role=Role.OWNER, status=RoleStatus.ACTIVE, origin=RoleOrigin.BOOTSTRAP,
                granted_by=None, approved_by=None, now=now,
            )  # fmt: skip
            sessions: dict[str, str] = {}
            for p in (alice, bob, carol, dave):
                principal, _ = await load_principal(c, p)
                sid = uid()
                await create_session(c, Session(sid, tenant, p, now - timedelta(seconds=30), "native:webauthn", 2, principal.security_revision, 1,
                                                SessionStatus.ACTIVE, now + timedelta(hours=8)))  # fmt: skip
                sessions[p] = sid
        return sessions

    sessions = asyncio.run(seed())
    app = create_app(
        Settings(database_url=rt_url, token_issuer=ISS, token_audience=AUD, public_base_url=AUD, environment="test", cell_uuid=CELL_ID),
        keyring=ring,
    )  # fmt: skip

    def h(who: str) -> dict[str, str]:
        tok = issue_access_token(ring, issuer=ISS, audience=AUD, subject=who, tenant_id=tenant, client_id="console", now=datetime.now(UTC),
                                 session_id=sessions[who], scope=frozenset({"openid"}))  # fmt: skip
        return {"Authorization": f"Bearer {tok}"}

    with TestClient(app, base_url=ISS) as http:

        def call(
            method: str, path: str, who: str, body: dict[str, Any] | None = None, expect: int = 200
        ) -> Any:
            r = http.request(method, path, headers=h(who), json=body)
            assert r.status_code == expect, (method, path, r.status_code, r.text)
            return r.json()

        def refused(
            method: str,
            path: str,
            who: str,
            body: dict[str, Any] | None,
            code: str,
            status: int = 403,
        ) -> None:
            r = http.request(method, path, headers=h(who), json=body)
            assert r.status_code == status and r.json()["error"]["code"] == code, (
                method,
                path,
                r.status_code,
                r.text,
            )

        def bill(ref: str, amount: str) -> str:
            made = call(
                "POST",
                "/v1/machine/payables/bills",
                alice,
                {"vendor": "Northwind GmbH", "reference": ref, "amount": amount, "currency": "EUR"},
                expect=201,
            )
            return str(made["bill_id"])

        call(
            "PUT", "/v1/machine/payables/policy", alice, {"currency": "EUR", "bank_hold_hours": 0}
        )  # the company pays in euros
        approve = "/v1/machine/payables/bills/{}/approve"
        small, large = bill("AR-001", "300.00"), bill("AR-002", "900.00")

        # a member approves nothing until an Owner gives them the right
        r = http.post(approve.format(small), headers=h(bob), json={})
        assert r.status_code == 403, r.text
        assert (
            http.get("/v1/machine/payables/bills", headers=h(bob)).status_code == 403
        )  # and sees nothing of the payables either
        assert call("GET", RIGHTS + "/me", bob)["items"] == []

        # the Owner gives it: bills only, up to 500 EUR
        given = call("POST", RIGHTS, alice, {"grantee_principal_id": bob, **GIVE}, expect=201)
        assert (
            given["kinds"] == ["BILLS"]
            and given["limit"]["currency"] == "EUR"
            and Decimal(given["limit"]["amount"]) == 500
        )
        assert call("GET", RIGHTS, alice)["items"][0]["grantee_principal_id"] == bob
        assert [i["kinds"] for i in call("GET", RIGHTS + "/me", bob)["items"]] == [["BILLS"]]
        assert call("GET", RIGHTS + "/me", carol)["items"] == []  # nobody else's

        # the right lets the member see what they approve, and nothing else
        assert {x["bill_id"] for x in call("GET", "/v1/machine/payables/bills", bob)["bills"]} >= {
            small,
            large,
        }
        assert call("GET", f"/v1/machine/payables/bills/{small}", bob)["bill_id"] == small
        call("GET", "/v1/machine/payables/policy", bob)
        for path in (
            "suppliers",
            "orders",
            "batches",
            "bank-changes",
        ):  # bills only: not suppliers, purchases, payments or bank changes
            assert http.get(f"/v1/machine/payables/{path}", headers=h(bob)).status_code == 403, path
        assert (
            http.get("/v1/machine/payables/bills", headers=h(carol)).status_code == 403
        )  # a member with no right still sees nothing

        # inside the limit it works; above it, it does not, and the bill is left as it was
        assert call("POST", approve.format(small), bob, {})["status"] == "APPROVED"
        refused("POST", approve.format(large), bob, {}, "APPROVAL_LIMIT_EXCEEDED")
        assert call("GET", f"/v1/machine/payables/bills/{large}", alice)["status"] != "APPROVED"
        # the right was for bills: it does not let the member release a payment
        r = http.post("/v1/machine/payables/batches/" + uid() + "/release", headers=h(bob), json={})
        assert r.status_code in (403, 404), r.text
        # whoever added the bill still does not approve it, whatever they hold
        refused("POST", approve.format(large), alice, {}, "APPROVER_ADDED_BILL")

        # what may not be given
        refused(
            "POST",
            RIGHTS,
            alice,
            {"grantee_principal_id": alice, **GIVE},
            "APPROVAL_SELF_GRANT",
            422,
        )
        refused(
            "POST",
            RIGHTS,
            alice,
            {"grantee_principal_id": dave, **GIVE},
            "APPROVAL_GRANTEE_NOT_MEMBER",
            422,
        )
        refused(
            "POST",
            RIGHTS,
            alice,
            {"grantee_principal_id": carol, **GIVE, "kinds": ["ROLES"]},
            "APPROVAL_KIND_UNKNOWN",
            422,
        )
        refused(
            "POST",
            RIGHTS,
            alice,
            {"grantee_principal_id": carol, **GIVE, "amount": "0"},
            "APPROVAL_LIMIT_INVALID",
            422,
        )
        # a member cannot give it, to themselves or to anyone, and cannot take it back
        r = http.post(RIGHTS, headers=h(bob), json={"grantee_principal_id": carol, **GIVE})
        assert r.status_code == 403, r.text
        r = http.post(f"{RIGHTS}/{given['authority_grant_id']}:revoke", headers=h(bob), json={})
        assert r.status_code == 403, r.text

        # giving again replaces the earlier right: one right in force, with the new limit
        again = call(
            "POST",
            RIGHTS,
            alice,
            {"grantee_principal_id": bob, **GIVE, "amount": "1000"},
            expect=201,
        )
        listed = call("GET", RIGHTS, alice)["items"]
        assert [i["authority_grant_id"] for i in listed] == [again["authority_grant_id"]]
        assert (
            call("POST", approve.format(large), bob, {})["status"] == "APPROVED"
        )  # 900 is now inside the limit

        # taking it back stops the next approval at once
        third = bill("AR-003", "50.00")
        ended = call("POST", f"{RIGHTS}/{again['authority_grant_id']}:revoke", alice, {})
        assert ended["status"] == "REVOKED"
        assert call("GET", RIGHTS, alice)["items"] == []
        r = http.post(approve.format(third), headers=h(bob), json={})
        assert r.status_code == 403, r.text
        refused("POST", f"{RIGHTS}/{uid()}:revoke", alice, {}, "APPROVAL_RIGHT_NOT_FOUND", 404)


def test_cr205_an_administrator_holds_what_the_owner_holds_until_the_role_ends(
    rt_url: str,
) -> None:
    tenant, alice, bob = (uid() for _ in range(3))

    async def run() -> None:
        now = datetime.now(UTC)
        async with engine(rt_url) as eng, tenant_transaction(eng, ctx(tenant)) as c:
            for p in (alice, bob):
                await create_principal(
                    c, Principal(p, tenant, PrincipalType.HUMAN, PrincipalStatus.ACTIVE, "uk-1")
                )
            await make_admin(c, tenant, [alice], OWNER_ACTIONS, SCOPE, delegable=True)
            await give_tenant_role(c, tenant, bob, "ADMIN")

            async def held() -> set[str]:
                return {
                    a
                    for g in await load_grants_for_grantee(c, bob)
                    if g.status is GrantStatus.ACTIVE and g.authority.actions
                    for a in g.authority.actions
                }

            async def give() -> str | None:
                return await seed_administrator_grant(
                    c, tenant, admin_principal_id=bob, inviter_principal_id=alice, catalog=catalog(), now=now
                )  # fmt: skip

            assert await give()
            assert set(OWNER_ACTIONS) <= await held()
            assert await give() is None  # repeating it issues nothing more
            role = next(a for a in await tenant_store.roles(c, principal_id=bob))
            await revoke_member(c, tenant, role.assignment_id, actor=alice, now=now)
            assert not await held()

    asyncio.run(run())
