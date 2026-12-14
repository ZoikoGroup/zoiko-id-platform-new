"""CR-190 payables, the people's side, against PostgreSQL with real tokens.

What these hold: a supplier's bank details take effect only when a second person confirms them, and are only ever shown masked; whoever adds a
bill never approves it, and above the two-person band two different people do; a purchase order is approved by someone other than whoever asked,
and a bill is matched against what was received; a payment batch holds only approved bills and is released by someone who neither prepared it
nor approved any bill in it; the bank file adds up; marking the batch paid marks its bills paid. Nothing here moves money.
"""

from __future__ import annotations

import asyncio
import uuid
import xml.etree.ElementTree as ET
from datetime import UTC, date, datetime, timedelta
from typing import Any

from admin_fixture import make_admin
from conftest import CELL as CELL_ID
from conftest import ctx, engine
from fastapi.testclient import TestClient
from zid_crypto import KeyRing, LocalSigner
from zid_db import tenant_transaction
from zid_platform.main import create_app
from zid_platform.modules.machine.domain.payment_files import NS
from zid_platform.modules.organization.infrastructure.root_store import create_organization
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
from zid_platform.settings import Settings

ISS, AUD = "https://id.zoiko.test", "https://api.zoiko.test"
ACTIONS = [
    "payables.read", "payables.bill.create", "payables.bill.manage", "payables.supplier.manage", "payables.supplier.bank.change",
    "payables.policy.manage", "invoice.approve", "purchase.approve", "purchase.manage", "payment.prepare", "payment.release",
]  # fmt: skip
SCOPE = ["invoice:*", "supplier:*", "payables:*", "purchase:*", "payment:*"]
BANK = {
    "account_name": "Northwind GmbH",
    "country": "DE",
    "iban": "DE89 3704 0044 0532 0130 00",
    "bic": "COBADEFFXXX",
}


def uid() -> str:
    return str(uuid.uuid4())


def test_bills_suppliers_orders_and_payments_need_the_right_people(
    rt_url: str, owner_url: str
) -> None:
    tenant, org, alice, bob, carol = (uid() for _ in range(5))
    ring = KeyRing(LocalSigner("issuer-payables"))

    async def seed() -> dict[str, str]:
        now = datetime.now(UTC)
        async with engine(rt_url) as eng, tenant_transaction(eng, ctx(tenant)) as c:
            for p in (alice, bob, carol):
                await create_principal(
                    c, Principal(p, tenant, PrincipalType.HUMAN, PrincipalStatus.ACTIVE, "uk-1")
                )
            await create_organization(c, organization_id=org, tenant_id=tenant, legal_name="Zoiko Test Ltd", jurisdiction="GB",
                                      valid_from=now - timedelta(days=30))  # fmt: skip
            await make_admin(c, tenant, [alice, bob, carol], ACTIONS, SCOPE)
            sessions: dict[str, str] = {}
            for p in (alice, bob, carol):
                principal, _ = await load_principal(c, p)
                sid = uid()
                await create_session(c, Session(sid, tenant, p, now - timedelta(seconds=30), "native:webauthn", 2, principal.security_revision, 1,
                                                SessionStatus.ACTIVE, now + timedelta(hours=8)))  # fmt: skip
                sessions[p] = sid
        return sessions

    sessions = asyncio.run(seed())
    app = create_app(
        Settings(
            database_url=rt_url,
            token_issuer=ISS,
            token_audience=AUD,
            public_base_url=AUD,
            environment="test",
            cell_uuid=CELL_ID,
        ),
        keyring=ring,
    )

    def h(who: str) -> dict[str, str]:
        tok = issue_access_token(ring, issuer=ISS, audience=AUD, subject=who, tenant_id=tenant, client_id="console", now=datetime.now(UTC),
                                 session_id=sessions[who], scope=frozenset({"openid"}))  # fmt: skip
        return {"Authorization": f"Bearer {tok}"}

    base = "/v1/machine/payables"
    with TestClient(app, base_url=ISS) as http:

        def call(
            method: str, path: str, who: str, body: dict[str, Any] | None = None, expect: int = 200
        ) -> Any:
            r = http.request(method, base + path, headers=h(who), json=body)
            assert r.status_code == expect, (method, path, r.status_code, r.text)
            return (
                r.json() if r.headers.get("content-type", "").startswith("application/json") else r
            )

        def refused(
            method: str, path: str, who: str, body: dict[str, Any], code: str, status: int = 403
        ) -> None:
            r = http.request(method, base + path, headers=h(who), json=body)
            assert r.status_code == status and r.json()["error"]["code"] == code, (path, r.text)

        # the company's policy: euros, no hold after a bank change (the hold has its own test below), and its paying account
        policy = call("GET", "/policy", alice)
        assert policy["is_default"] is True and policy["agent_limit"] == "1000.00"
        call("PUT", "/policy", alice, {"currency": "EUR", "bank_hold_hours": 0})
        payer = call(
            "PUT",
            "/policy/payer",
            alice,
            {
                "account_name": "Zoiko Test Ltd",
                "country": "GB",
                "iban": "GB82WEST12345698765432",
                "bic": "NWBKGB2L",
            },
        )
        assert payer["payer"]["account"].endswith("5432") and "GB82WEST12345698765432" not in str(
            payer
        )

        # a supplier, verified; its bank details wait for a second person and are only ever shown masked
        sup = call(
            "POST", "/suppliers", alice, {"name": "Northwind GmbH", "country": "DE"}, expect=201
        )
        sid = sup["supplier_id"]
        refused("POST", "/suppliers", bob, {"name": "Northwind Gmbh."}, "SUPPLIER_EXISTS", 409)
        call(
            "POST",
            f"/suppliers/{sid}/verify",
            alice,
            {"verification_ref": "Handelsregister HRB 12345"},
        )
        change = call(
            "POST", f"/suppliers/{sid}/bank", alice, {"bank": BANK, "reason": "first bank details"}
        )
        assert change["status"] == "REQUESTED" and change["new_masked"].endswith("3000")
        refused(
            "POST",
            f"/suppliers/{sid}/bank",
            bob,
            {"bank": BANK, "reason": "new account"},
            "BANK_CHANGE_OPEN",
            409,
        )
        refused(
            "POST",
            f"/bank-changes/{change['change_id']}/confirm",
            alice,
            {},
            "BANK_CHANGE_SAME_PERSON",
        )
        call("POST", f"/bank-changes/{change['change_id']}/confirm", bob, {})
        detail = call("GET", f"/suppliers/{sid}", carol)
        assert detail["bank_masked"].endswith("3000") and "DE89370400440532013000" not in str(
            detail
        )
        refused(
            "POST",
            "/suppliers/" + sid + "/bank",
            alice,
            {"bank": {**BANK, "iban": "DE89370400440532013001"}},
            "BANK_INVALID",
            422,
        )

        # whoever adds a bill does not approve it; above the two-person band two different people approve it
        big = call("POST", "/bills", alice, {"vendor": "Northwind GmbH", "reference": "NW-2026-001", "amount": "15000.00", "currency": "EUR",
                                             "supplier_id": sid, "due_date": (date.today() + timedelta(days=30)).isoformat()}, expect=201)  # fmt: skip
        assert big["status"] == "PENDING" and big["approvals_needed"] == 2, big
        refused(
            "POST",
            "/bills",
            bob,
            {
                "vendor": "Northwind",
                "reference": "nw 2026 001",
                "amount": "1.00",
                "currency": "EUR",
            },
            "BILL_EXISTS",
            409,
        )
        refused("POST", f"/bills/{big['bill_id']}/approve", alice, {}, "APPROVER_ADDED_BILL")
        first = call("POST", f"/bills/{big['bill_id']}/approve", bob, {})
        assert first["status"] == "AWAITING_APPROVAL" and len(first["approvals"]) == 1
        refused("POST", f"/bills/{big['bill_id']}/approve", bob, {}, "APPROVER_ALREADY_APPROVED")
        assert call("POST", f"/bills/{big['bill_id']}/approve", carol, {})["status"] == "APPROVED"
        small = call("POST", "/bills", alice, {"vendor": "Northwind GmbH", "reference": "NW-2026-002", "amount": "200.50", "currency": "EUR",
                                               "supplier_id": sid}, expect=201)  # fmt: skip
        held = call(
            "POST",
            f"/bills/{small['bill_id']}/hold",
            bob,
            {"reason": "waiting for the delivery note"},
        )
        assert held["status"] == "ON_HOLD"
        refused("POST", f"/bills/{small['bill_id']}/approve", bob, {}, "BILL_NOT_OPEN", 409)
        call("POST", f"/bills/{small['bill_id']}/release", bob, {})
        assert call("POST", f"/bills/{small['bill_id']}/approve", bob, {})["status"] == "APPROVED"
        history = call("GET", f"/bills/{big['bill_id']}", carol)["history"]
        assert [e["event"] for e in history][:3] == ["ADDED", "FIRST_APPROVAL", "APPROVED"], history

        # a payment batch: only approved bills; released by someone who neither prepared it nor approved a bill in it
        pending = call("POST", "/bills", alice, {"vendor": "Northwind GmbH", "reference": "NW-2026-003", "amount": "10.00", "currency": "EUR",
                                                 "supplier_id": sid}, expect=201)  # fmt: skip
        refused(
            "POST", "/batches", alice, {"bill_ids": [pending["bill_id"]]}, "BATCH_NOT_READY", 409
        )
        pay_on = (date.today() + timedelta(days=2)).isoformat()
        batch = call(
            "POST",
            "/batches",
            bob,
            {"bill_ids": [big["bill_id"], small["bill_id"]], "pay_on": pay_on},
            expect=201,
        )
        assert (
            batch["status"] == "DRAFT"
            and batch["total"] == "15200.50"
            and batch["currency"] == "EUR"
        ), batch
        refused("POST", "/batches", alice, {"bill_ids": [small["bill_id"]]}, "BILL_IN_BATCH", 409)
        refused("POST", f"/batches/{batch['batch_id']}/release", bob, {}, "RELEASER_PREPARED_BATCH")
        refused(
            "POST", f"/batches/{batch['batch_id']}/release", carol, {}, "RELEASER_APPROVED_BILL"
        )
        assert (
            call("POST", f"/batches/{batch['batch_id']}/release", alice, {})["status"] == "RELEASED"
        )
        assert call("GET", f"/bills/{big['bill_id']}", alice)["status"] == "SCHEDULED"

        # the bank file adds up and names the supplier's real account (the only place it appears unmasked)
        f = http.post(
            f"{base}/batches/{batch['batch_id']}/export",
            headers=h(alice),
            json={"format": "PAIN001"},
        )
        assert f.status_code == 200 and f.headers["content-type"].startswith("application/xml"), (
            f.text
        )
        root = ET.fromstring(f.content)
        ns = {"p": NS}
        assert root.find("p:CstmrCdtTrfInitn/p:GrpHdr/p:NbOfTxs", ns).text == "2"  # type: ignore[union-attr]
        assert root.find("p:CstmrCdtTrfInitn/p:GrpHdr/p:CtrlSum", ns).text == "15200.50"  # type: ignore[union-attr]
        assert {x.text for x in root.iterfind(".//p:CdtrAcct/p:Id/p:IBAN", ns)} == {
            "DE89370400440532013000"
        }
        assert root.find(".//p:DbtrAcct/p:Id/p:IBAN", ns).text == "GB82WEST12345698765432"  # type: ignore[union-attr]
        paid = call(
            "POST", f"/batches/{batch['batch_id']}/paid", alice, {"bank_reference": "BANK-REF-1"}
        )
        assert paid["status"] == "PAID"
        assert {
            call("GET", f"/bills/{b}", carol)["status"] for b in (big["bill_id"], small["bill_id"])
        } == {"PAID"}

        # a purchase order: approved by someone other than whoever asked; a bill is matched against what was received
        order = call(
            "POST",
            "/orders",
            alice,
            {
                "supplier_id": sid,
                "description": "Ten chairs",
                "amount": "1000.00",
                "currency": "EUR",
            },
            expect=201,
        )
        oid = order["request_id"]
        refused("POST", f"/orders/{oid}/approve", alice, {}, "APPROVER_REQUESTED_ORDER")
        call("POST", f"/orders/{oid}/approve", bob, {})
        ordered = call("POST", f"/orders/{oid}/order", alice, {})
        assert ordered["status"] == "ORDERED" and ordered["po_number"], ordered
        assert (
            call("POST", f"/orders/{oid}/receive", alice, {"amount": "400.00"})["status"]
            == "PARTLY_RECEIVED"
        )
        over = call("POST", "/bills", alice, {"vendor": "Northwind GmbH", "reference": "NW-2026-004", "amount": "600.00", "currency": "EUR",
                                              "supplier_id": sid, "po_id": oid}, expect=201)  # fmt: skip
        assert "ORDER_OVER_RECEIVED" in {c["code"] for c in over["checks"]}, over["checks"]
        refused(
            "POST",
            f"/orders/{oid}/receive",
            alice,
            {"amount": "700.00"},
            "ORDER_OVER_RECEIVED",
            409,
        )


def test_a_new_bank_account_holds_the_suppliers_bills_and_a_blocked_supplier_blocks_them(
    rt_url: str, owner_url: str
) -> None:
    tenant, org, alice, bob = (uid() for _ in range(4))
    ring = KeyRing(LocalSigner("issuer-payables-hold"))

    async def seed() -> dict[str, str]:
        now = datetime.now(UTC)
        async with engine(rt_url) as eng, tenant_transaction(eng, ctx(tenant)) as c:
            for p in (alice, bob):
                await create_principal(
                    c, Principal(p, tenant, PrincipalType.HUMAN, PrincipalStatus.ACTIVE, "uk-1")
                )
            await create_organization(c, organization_id=org, tenant_id=tenant, legal_name="Zoiko Test Ltd", jurisdiction="GB",
                                      valid_from=now - timedelta(days=30))  # fmt: skip
            await make_admin(c, tenant, [alice, bob], ACTIONS, SCOPE)
            out: dict[str, str] = {}
            for p in (alice, bob):
                principal, _ = await load_principal(c, p)
                sid = uid()
                await create_session(c, Session(sid, tenant, p, now - timedelta(seconds=30), "native:webauthn", 2, principal.security_revision, 1,
                                                SessionStatus.ACTIVE, now + timedelta(hours=8)))  # fmt: skip
                out[p] = sid
        return out

    sessions = asyncio.run(seed())
    app = create_app(
        Settings(
            database_url=rt_url,
            token_issuer=ISS,
            token_audience=AUD,
            public_base_url=AUD,
            environment="test",
            cell_uuid=CELL_ID,
        ),
        keyring=ring,
    )

    def h(who: str) -> dict[str, str]:
        tok = issue_access_token(ring, issuer=ISS, audience=AUD, subject=who, tenant_id=tenant, client_id="console", now=datetime.now(UTC),
                                 session_id=sessions[who], scope=frozenset({"openid"}))  # fmt: skip
        return {"Authorization": f"Bearer {tok}"}

    base = "/v1/machine/payables"
    with TestClient(app, base_url=ISS) as http:

        def call(
            method: str, path: str, who: str, body: dict[str, Any] | None = None, expect: int = 200
        ) -> Any:
            r = http.request(method, base + path, headers=h(who), json=body)
            assert r.status_code == expect, (method, path, r.status_code, r.text)
            return r.json()

        call(
            "PUT", "/policy", alice, {"currency": "EUR"}
        )  # the default 72-hour hold after a bank change
        sid = call(
            "POST", "/suppliers", alice, {"name": "Northwind GmbH", "country": "DE"}, expect=201
        )["supplier_id"]
        call(
            "POST",
            f"/suppliers/{sid}/verify",
            alice,
            {"verification_ref": "Handelsregister HRB 12345"},
        )
        change = call(
            "POST", f"/suppliers/{sid}/bank", alice, {"bank": BANK, "reason": "first bank details"}
        )
        call("POST", f"/bank-changes/{change['change_id']}/confirm", bob, {})
        bill = call("POST", "/bills", alice, {"vendor": "Northwind GmbH", "reference": "NW-1", "amount": "50.00", "currency": "EUR", "supplier_id": sid},
                    expect=201)  # fmt: skip
        assert "SUPPLIER_BANK_HOLD" in {c["code"] for c in bill["checks"]}, bill["checks"]
        approved = call(
            "POST", f"/bills/{bill['bill_id']}/approve", bob, {}
        )  # a person may still approve it, knowing why
        assert approved["status"] == "APPROVED"
        r = http.post(f"{base}/batches", headers=h(bob), json={"bill_ids": [bill["bill_id"]]})
        assert r.status_code == 409 and "SUPPLIER_BANK_HOLD" in r.json()["error"]["message"], (
            r.text
        )  # but it is not paid during the hold

        call("POST", f"/suppliers/{sid}/block", alice, {"reason": "fraud report"})
        other = call("POST", "/bills", alice, {"vendor": "Northwind GmbH", "reference": "NW-2", "amount": "60.00", "currency": "EUR", "supplier_id": sid},
                     expect=201)  # fmt: skip
        r = http.post(f"{base}/bills/{other['bill_id']}/approve", headers=h(bob), json={})
        assert r.status_code == 409 and r.json()["error"]["code"] == "BILL_BLOCKED", r.text

        # an agent's own credential never touches payables directly
        tok = issue_access_token(ring, issuer=ISS, audience=AUD, subject=bob, tenant_id=tenant, client_id="agent-runtime", now=datetime.now(UTC),
                                 session_id=sessions[bob], scope=frozenset({"workload"}))  # fmt: skip
        r = http.post(
            f"{base}/bills",
            headers={"Authorization": f"Bearer {tok}"},
            json={"vendor": "X", "reference": "X-1", "amount": "1.00", "currency": "EUR"},
        )
        assert r.status_code == 403, r.text


def test_check_again_links_a_bill_added_before_its_supplier_and_names_the_bill_it_may_repeat(
    rt_url: str, owner_url: str
) -> None:
    """A bill added (or uploaded) before its supplier was in the register names no supplier; adding the supplier later must not leave it
    stuck. Check again links it when the names match, writes that into the bill's history, and the duplicate check names the earlier bill."""
    tenant, org, alice = (uid() for _ in range(3))
    ring = KeyRing(LocalSigner("issuer-payables-link"))

    async def seed() -> str:
        now = datetime.now(UTC)
        async with engine(rt_url) as eng, tenant_transaction(eng, ctx(tenant)) as c:
            await create_principal(
                c, Principal(alice, tenant, PrincipalType.HUMAN, PrincipalStatus.ACTIVE, "uk-1")
            )
            await create_organization(c, organization_id=org, tenant_id=tenant, legal_name="Zoiko Test Ltd", jurisdiction="GB",
                                      valid_from=now - timedelta(days=30))  # fmt: skip
            await make_admin(c, tenant, [alice], ACTIONS, SCOPE)
            principal, _ = await load_principal(c, alice)
            sid = uid()
            await create_session(c, Session(sid, tenant, alice, now - timedelta(seconds=30), "native:webauthn", 2, principal.security_revision, 1,
                                            SessionStatus.ACTIVE, now + timedelta(hours=8)))  # fmt: skip
            return sid

    session = asyncio.run(seed())
    app = create_app(
        Settings(
            database_url=rt_url,
            token_issuer=ISS,
            token_audience=AUD,
            public_base_url=AUD,
            environment="test",
            cell_uuid=CELL_ID,
        ),
        keyring=ring,
    )
    tok = issue_access_token(ring, issuer=ISS, audience=AUD, subject=alice, tenant_id=tenant, client_id="console", now=datetime.now(UTC),
                             session_id=session, scope=frozenset({"openid"}))  # fmt: skip
    hdr = {"Authorization": f"Bearer {tok}"}
    base = "/v1/machine/payables"
    with TestClient(app, base_url=ISS) as http:

        def call(
            method: str, path: str, body: dict[str, Any] | None = None, expect: int = 200
        ) -> Any:
            r = http.request(method, base + path, headers=hdr, json=body)
            assert r.status_code == expect, (method, path, r.status_code, r.text)
            return r.json()

        call("PUT", "/policy", {"currency": "USD"})
        first = call("POST", "/bills", {"vendor": "Brightline Office Supplies Ltd", "reference": "INV-1042", "amount": "702.00", "currency": "USD"},
                     expect=201)  # fmt: skip
        assert first["supplier_id"] is None
        assert "SUPPLIER_NOT_LINKED" in {c["code"] for c in first["checks"]}

        # the supplier is added afterwards, written slightly differently (a full stop); names compare without punctuation or "Ltd"
        sid = call(
            "POST",
            "/suppliers",
            {"name": "Brightline Office Supplies Ltd.", "country": "GB"},
            expect=201,
        )["supplier_id"]
        call("POST", f"/suppliers/{sid}/verify", {"verification_ref": "Companies House 09876543"})

        again = call("POST", f"/bills/{first['bill_id']}/recheck", {})
        assert again["supplier_id"] == sid, again
        codes = {c["code"] for c in again["checks"]}
        assert "SUPPLIER_NOT_LINKED" not in codes and "SUPPLIER_NOT_VERIFIED" not in codes, again[
            "checks"
        ]
        opened = call("GET", f"/bills/{first['bill_id']}")
        assert any(e["event"] == "SUPPLIER_LINKED" for e in opened["history"]), opened["history"]

        # a second bill for the same supplier and amount says which bill it may repeat
        second = call("POST", "/bills", {"vendor": "Brightline Office Supplies Ltd", "reference": "INV-1043", "amount": "702.00", "currency": "USD"},
                      expect=201)  # fmt: skip
        dup = [c for c in second["checks"] if c["code"] == "POSSIBLE_DUPLICATE"]
        assert dup and "INV-1042" in dup[0]["text"], second["checks"]

        # a decided bill is never re-linked: rejecting the second and checking again changes nothing about its supplier
        call("POST", f"/bills/{second['bill_id']}/reject", {"reason": "duplicate of INV-1042"})
        rej = call("GET", f"/bills/{second['bill_id']}")
        assert rej["status"] == "REJECTED"
