"""The platform's own agent tools run end to end against PostgreSQL with real tokens and the real gateway: evidence.lookup, invoices.approve, purchases.create.

What these hold: the agent asks the gateway, gets a one-use grant, hands it back with the exact arguments, and the tool runs; the action ends EXECUTED with a receipt;
a second use of the grant is refused; other arguments than the ones approved are refused; another agent cannot use the grant; a bill approves once; a purchase request is
recorded, never paid; and a person (not the agent) adds the bills.
"""

from __future__ import annotations

import asyncio
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

from admin_fixture import make_admin
from conftest import CELL, ctx, engine
from fastapi.testclient import TestClient
from sqlalchemy import text
from zid_crypto import KeyRing, LocalSigner
from zid_db import tenant_transaction
from zid_platform.main import create_app
from zid_platform.modules.machine.domain.agents import (
    AgentProfile,
    AgentStatus,
    BlueprintRelease,
    ReviewStatus,
    SideEffect,
    Tool,
    ToolStatus,
)
from zid_platform.modules.machine.domain.tool_gateway import args_digest
from zid_platform.modules.machine.infrastructure.machine_store import (
    save_agent,
    save_blueprint,
    save_tool,
)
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
DIGEST = "sha256:" + "a" * 64
ACTIONS = [
    "evidence.read",
    "invoice.approve",
    "purchase.create",
    "machine.agent.read",
    "machine.agent.manage",
    "payables.read",
    "payables.bill.create",
]


def uid() -> str:
    return str(uuid.uuid4())


def test_the_three_builtin_tools_run_with_a_grant_and_leave_a_receipt(
    rt_url: str, owner_url: str
) -> None:
    tenant, sponsor, operator, publisher, server, org, person, agent, other = (
        uid() for _ in range(9)
    )
    ring = KeyRing(LocalSigner("issuer-builtin"))

    async def seed() -> None:
        async with engine(rt_url) as eng, tenant_transaction(eng, ctx(tenant)) as c:
            for p, kind in (
                (sponsor, PrincipalType.HUMAN),
                (operator, PrincipalType.HUMAN),
                (publisher, PrincipalType.HUMAN),
                (person, PrincipalType.HUMAN),
                (server, PrincipalType.SERVICE),
            ):
                await create_principal(
                    c, Principal(p, tenant, kind, PrincipalStatus.ACTIVE, "uk-1")
                )
            await create_organization(
                c,
                organization_id=org,
                tenant_id=tenant,
                legal_name="Acme Ltd",
                jurisdiction="GB",
                valid_from=datetime.now(UTC) - timedelta(days=30),
            )
            await save_blueprint(
                c,
                tenant,
                BlueprintRelease("bp", "1", DIGEST, DIGEST, publisher, ReviewStatus.APPROVED),
            )
            tools = (
                ("evidence.lookup", "evidence.read", 1, SideEffect.NONE),
                ("invoices.approve", "invoice.approve", 2, SideEffect.REVERSIBLE),
                ("purchases.create", "purchase.create", 2, SideEffect.REVERSIBLE),
            )
            for tool_id, action, risk, effect in tools:
                await save_tool(
                    c,
                    tenant,
                    Tool(
                        tool_id, "1", server, action, risk, effect, False, False, ToolStatus.DRAFT
                    ),
                )
            for a in (agent, other):
                await save_agent(
                    c,
                    AgentProfile(
                        a,
                        tenant,
                        f"bot-{a[:4]}",
                        "bp",
                        "1",
                        publisher,
                        operator,
                        sponsor,
                        org,
                        "",
                        frozenset({"evidence.lookup", "invoices.approve", "purchases.create"}),
                        2,
                        AgentStatus.DRAFT,
                    ),
                )
                await create_principal(
                    c,
                    Principal(
                        a,
                        tenant,
                        PrincipalType.AI_AGENT,
                        PrincipalStatus.ACTIVE,
                        "uk-1",
                        sponsor_principal_id=sponsor,
                    ),
                )
            await make_admin(
                c, tenant, [agent, other, person], ACTIONS, ["agent:*", "invoice:*", "purchase:*"]
            )
        async with engine(owner_url) as eng, eng.begin() as c:
            await c.execute(
                text("UPDATE agent.agent_profile SET status = 'ACTIVE' WHERE tenant_id = :t"),
                {"t": uuid.UUID(tenant)},
            )
            await c.execute(
                text("UPDATE agent.tool_capability SET status = 'ACTIVE' WHERE tenant_id = :t"),
                {"t": uuid.UUID(tenant)},
            )

    async def session_for(p: str) -> str:
        sid, t = uid(), datetime.now(UTC)
        async with engine(rt_url) as eng, tenant_transaction(eng, ctx(tenant)) as c:
            principal, _ = await load_principal(c, p)
            await create_session(
                c,
                Session(
                    sid,
                    tenant,
                    p,
                    t - timedelta(seconds=30),
                    "native:webauthn",
                    2,
                    principal.security_revision,
                    1,
                    SessionStatus.ACTIVE,
                    t + timedelta(hours=8),
                ),
            )
        return sid

    asyncio.run(seed())
    sessions = {p: asyncio.run(session_for(p)) for p in (agent, other, person)}
    app = create_app(
        Settings(
            database_url=rt_url,
            token_issuer=ISS,
            token_audience=AUD,
            public_base_url=AUD,
            environment="test",
            cell_uuid=CELL,
        ),
        keyring=ring,
    )

    def bearer(sub: str, scope: frozenset[str] = frozenset({"workload"})) -> dict[str, str]:
        tok = issue_access_token(
            ring,
            issuer=ISS,
            audience=AUD,
            subject=sub,
            tenant_id=tenant,
            client_id="agent-runtime",
            now=datetime.now(UTC),
            session_id=sessions[sub],
            scope=scope,
        )
        return {"Authorization": f"Bearer {tok}"}

    def grant(
        http: TestClient,
        tool_id: str,
        arguments: dict[str, Any],
        who: str = agent,
        resource: tuple[str, str] | None = None,
    ) -> Any:
        kind, ref = resource or (
            ("invoice", str(arguments.get("bill_id")))
            if tool_id == "invoices.approve"
            else ("purchase", "new")
            if tool_id == "purchases.create"
            else ("agent", "any")
        )
        return http.post(
            "/v1/machine/tool-calls:authorize", headers=bearer(who),
            json={"tool_id": tool_id, "resource_type": kind, "resource_id": ref, "arguments_digest": args_digest(arguments)},
        )  # fmt: skip

    def run(http: TestClient, tool_id: str, arguments: dict[str, Any], who: str = agent) -> Any:
        g = grant(http, tool_id, arguments, who)
        assert g.status_code == 200, g.text
        return http.post(
            "/v1/machine/tool-calls:execute",
            headers=bearer(who),
            json={"grant": g.json()["grant"], "arguments": arguments},
        ), g.json()["grant"]

    with TestClient(app, base_url=ISS) as http:
        # a person (not the agent) adds the bill; the agent's own credential cannot
        bill_body = {
            "vendor": "Acme Supplies",
            "reference": "INV-1001",
            "amount": "250.00",
            "currency": "GBP",
        }
        assert http.post(
            "/v1/machine/bills", headers=bearer(agent), json=bill_body
        ).status_code in (401, 403)
        added = http.post(
            "/v1/machine/bills", headers=bearer(person, frozenset({"openid"})), json=bill_body
        )
        assert added.status_code == 201, added.text
        bill_id = added.json()["bill_id"]
        assert (
            http.post(
                "/v1/machine/bills", headers=bearer(person, frozenset({"openid"})), json=bill_body
            ).status_code
            == 409
        )

        # invoices.approve without a mandate: the call runs and records honestly that nothing was approved; the bill stays for people
        done, spent = run(http, "invoices.approve", {"bill_id": bill_id})
        assert done.status_code == 200, done.text
        body = done.json()
        assert body["outcome"] == "FAILED" and body["result"]["error"] == "MANDATE_REQUIRED", body
        bills = http.get("/v1/machine/bills", headers=bearer(person, frozenset({"openid"}))).json()[
            "bills"
        ]
        assert bills[0]["status"] == "PENDING" and bills[0]["approved_by"] is None
        # the same grant cannot run twice
        again = http.post(
            "/v1/machine/tool-calls:execute",
            headers=bearer(agent),
            json={"grant": spent, "arguments": {"bill_id": bill_id}},
        )
        assert again.status_code == 409 and again.json()["error"]["code"] == "TOOL_GRANT_USED"
        # a grant decided for another resource is not spent on this bill
        elsewhere = grant(http, "invoices.approve", {"bill_id": bill_id}, resource=("agent", "any"))
        assert elsewhere.status_code == 200, elsewhere.text
        moved = http.post(
            "/v1/machine/tool-calls:execute",
            headers=bearer(agent),
            json={"grant": elsewhere.json()["grant"], "arguments": {"bill_id": bill_id}},
        )
        assert (
            moved.status_code == 403 and moved.json()["error"]["code"] == "TOOL_GRANT_RESOURCE"
        ), moved.text

        # other arguments than the ones approved, another agent, and malformed arguments are refused
        g = grant(http, "invoices.approve", {"bill_id": bill_id})
        wrong = http.post(
            "/v1/machine/tool-calls:execute",
            headers=bearer(agent),
            json={"grant": g.json()["grant"], "arguments": {"bill_id": uid()}},
        )
        assert wrong.status_code == 403 and wrong.json()["error"]["code"] == "TOOL_GRANT_ARGUMENTS"
        thief = http.post(
            "/v1/machine/tool-calls:execute",
            headers=bearer(other),
            json={"grant": g.json()["grant"], "arguments": {"bill_id": bill_id}},
        )
        assert thief.status_code == 403 and thief.json()["error"]["code"] == "TOOL_GRANT_AGENT"
        bad = {"bill_id": "not-a-bill", "extra": 1}
        bad_run = http.post(
            "/v1/machine/tool-calls:execute",
            headers=bearer(agent),
            json={"grant": grant(http, "invoices.approve", bad).json()["grant"], "arguments": bad},
        )
        assert bad_run.status_code == 422 and bad_run.json()["error"]["code"] == "TOOL_CALL_INVALID"

        # purchases.create: a request is recorded against the action, never paid
        purchase = {
            "vendor": "Acme Supplies",
            "description": "Ten laptops",
            "amount": "12000.00",
            "currency": "GBP",
        }
        made, _ = run(http, "purchases.create", purchase)
        assert made.status_code == 200, made.text
        assert (
            made.json()["outcome"] == "EXECUTED" and made.json()["result"]["status"] == "REQUESTED"
        )
        listed = http.get(
            "/v1/machine/purchase-requests", headers=bearer(person, frozenset({"openid"}))
        ).json()["purchase_requests"]
        assert (
            len(listed) == 1
            and listed[0]["amount"] == "12000.00"
            and listed[0]["requested_by"] == agent
        )

        # evidence.lookup: reads the audit trail and changes nothing
        looked, _ = run(
            http, "evidence.lookup", {"target_type": "agent", "target_ref": agent, "limit": 5}
        )
        assert looked.status_code == 200, looked.text
        assert looked.json()["outcome"] == "EXECUTED" and isinstance(
            looked.json()["result"]["records"], list
        )


def test_purchases_create_in_its_real_setting_spends_the_mandate_and_commits_the_held_capacity(
    rt_url: str, owner_url: str
) -> None:
    """The shipped preset: external transaction, risk 3, always a mandate. The agent holds capacity first; the tool records the request, never pays, and the capacity is committed."""
    from decimal import Decimal

    from zid_platform.modules.machine.application import payables
    from zid_platform.modules.mandate.domain.ledger import Amounts, Budget, MandateStatus
    from zid_platform.modules.mandate.domain.subagent import MandateTerms
    from zid_platform.modules.mandate.infrastructure.ledger_store import (
        MandateRecord,
        create_mandate,
        read_balance,
        reserve_capacity,
    )

    tenant, sponsor, operator, publisher, server, org, person, agent = (uid() for _ in range(8))
    t, cell = uuid.UUID(tenant), uuid.UUID(CELL)
    ring = KeyRing(LocalSigner("issuer-builtin-mandate"))
    mid = uuid.uuid4()
    held: dict[str, Any] = {}

    async def seed() -> None:
        now = datetime.now(UTC)
        async with engine(rt_url) as eng, tenant_transaction(eng, ctx(tenant)) as c:
            for p, kind in (
                (sponsor, PrincipalType.HUMAN),
                (operator, PrincipalType.HUMAN),
                (publisher, PrincipalType.HUMAN),
                (person, PrincipalType.HUMAN),
                (server, PrincipalType.SERVICE),
            ):
                await create_principal(
                    c, Principal(p, tenant, kind, PrincipalStatus.ACTIVE, "uk-1")
                )
            await create_organization(
                c,
                organization_id=org,
                tenant_id=tenant,
                legal_name="Acme Ltd",
                jurisdiction="GB",
                valid_from=now - timedelta(days=30),
            )
            await save_blueprint(
                c,
                tenant,
                BlueprintRelease("bp", "1", DIGEST, DIGEST, publisher, ReviewStatus.APPROVED),
            )
            await save_tool(
                c,
                tenant,
                Tool(
                    "purchases.create",
                    "1",
                    server,
                    "purchase.create",
                    3,
                    SideEffect.EXTERNAL_TRANSACTION,
                    True,
                    False,
                    ToolStatus.DRAFT,
                ),
            )
            await save_tool(
                c,
                tenant,
                Tool(
                    "invoices.approve",
                    "1",
                    server,
                    "invoice.approve",
                    2,
                    SideEffect.REVERSIBLE,
                    True,
                    False,
                    ToolStatus.DRAFT,
                ),
            )
            await save_agent(
                c,
                AgentProfile(
                    agent,
                    tenant,
                    "bot-buy",
                    "bp",
                    "1",
                    publisher,
                    operator,
                    sponsor,
                    org,
                    "",
                    frozenset({"purchases.create", "invoices.approve"}),
                    2,
                    AgentStatus.DRAFT,
                ),
            )
            await create_principal(
                c,
                Principal(
                    agent,
                    tenant,
                    PrincipalType.AI_AGENT,
                    PrincipalStatus.ACTIVE,
                    "uk-1",
                    sponsor_principal_id=sponsor,
                ),
            )
            await make_admin(
                c, tenant, [agent, person], ACTIONS, ["agent:*", "invoice:*", "purchase:*"]
            )
            await create_mandate(
                c,
                MandateRecord(
                    mandate_id=mid, tenant_id=t, authority_grant_id=uuid.uuid4(), represented_principal_id=uuid.UUID(person), executor_principal_id=uuid.UUID(agent), purpose_id=uuid.uuid4(),
                    resource_scope_id=uuid.uuid4(), allowed_actions=("purchase.create", "invoice.approve"), budget=Budget(currency="GBP", value_limit=Decimal(50000)), home_cell_id=cell, status=MandateStatus.ACTIVE,
                    valid_from=now - timedelta(hours=1), valid_to=now + timedelta(days=1), created_by_principal_id=uuid.UUID(person),
                ),
                terms=MandateTerms(
                    mandate_id=str(mid), executor_principal_id=agent, represented_principal_id=person, purpose_id=str(uuid.uuid4()), actions=frozenset({"purchase.create", "invoice.approve"}),
                    resource_scope=frozenset({"purchase:*", "invoice:*"}), tools=frozenset({"purchases.create", "invoices.approve"}), jurisdictions=frozenset({"GB"}), valid_from=now - timedelta(hours=1),
                    valid_to=now + timedelta(days=1), delegation_allowed=False, max_delegation_depth=0, status=MandateStatus.ACTIVE,
                ),
            )  # fmt: skip
        async with engine(owner_url) as eng, eng.begin() as c:
            await c.execute(
                text(
                    "INSERT INTO agent.writer_fence (tenant_id, cell_id, epoch) VALUES (:t, :c, 3) ON CONFLICT (tenant_id) DO NOTHING"
                ),
                {"t": t, "c": cell},
            )
            await c.execute(
                text("UPDATE agent.agent_profile SET status = 'ACTIVE' WHERE tenant_id = :t"),
                {"t": t},
            )
            await c.execute(
                text("UPDATE agent.tool_capability SET status = 'ACTIVE' WHERE tenant_id = :t"),
                {"t": t},
            )
        async with engine(rt_url) as eng, tenant_transaction(eng, ctx(tenant)) as c:
            res = await reserve_capacity(
                c,
                tenant_id=t,
                mandate_id=mid,
                idempotency_key="buy-1",
                transaction_context="ctx-buy-1",
                amounts=Amounts(Decimal(12000), 1, 0),
                currency="GBP",
                cell_id=cell,
                writer_epoch=3,
                now=now,
            )
            held["reservation"] = str(res.reservation_id)
            # a person's side: the company works in GBP, a verified supplier, a bill inside the agent's band
            await payables.set_policy(c, tenant, {"currency": "GBP"}, by=person)
            sup = await payables.add_supplier(
                c, tenant, {"name": "Acme Supplies", "country": "GB"}, by=person
            )
            await payables.supplier_status(
                c,
                tenant,
                sup["supplier_id"],
                "verify",
                {"verification_ref": "Companies House 01234567"},
                by=person,
            )
            bill = await payables.add_bill(
                c,
                tenant,
                {
                    "vendor": "Acme Supplies",
                    "reference": "INV-77",
                    "amount": "250.00",
                    "currency": "GBP",
                    "supplier_id": sup["supplier_id"],
                },
                by=person,
            )
            held["bill"] = bill["bill_id"]
            bill_hold = await reserve_capacity(
                c, tenant_id=t, mandate_id=mid, idempotency_key="bill-1", transaction_context="ctx-bill-1", amounts=Amounts(Decimal(250), 1, 0),
                currency="GBP", cell_id=cell, writer_epoch=3, now=now,
            )  # fmt: skip
            held["bill_reservation"] = str(bill_hold.reservation_id)

    async def balance() -> Any:
        async with engine(rt_url) as eng, tenant_transaction(eng, ctx(tenant)) as c:
            return await read_balance(c, mid)

    async def session_for(p: str) -> str:
        sid, now = uid(), datetime.now(UTC)
        async with engine(rt_url) as eng, tenant_transaction(eng, ctx(tenant)) as c:
            principal, _ = await load_principal(c, p)
            await create_session(
                c,
                Session(
                    sid,
                    tenant,
                    p,
                    now - timedelta(seconds=30),
                    "native:webauthn",
                    2,
                    principal.security_revision,
                    1,
                    SessionStatus.ACTIVE,
                    now + timedelta(hours=8),
                ),
            )
        return sid

    asyncio.run(seed())
    sid = asyncio.run(session_for(agent))
    app = create_app(
        Settings(
            database_url=rt_url,
            token_issuer=ISS,
            token_audience=AUD,
            public_base_url=AUD,
            environment="test",
            cell_uuid=CELL,
        ),
        keyring=ring,
    )
    tok = issue_access_token(
        ring,
        issuer=ISS,
        audience=AUD,
        subject=agent,
        tenant_id=tenant,
        client_id="agent-runtime",
        now=datetime.now(UTC),
        session_id=sid,
        scope=frozenset({"workload"}),
    )
    headers = {"Authorization": f"Bearer {tok}"}
    purchase = {
        "vendor": "Acme Supplies",
        "description": "Ten laptops",
        "amount": "12000.00",
        "currency": "GBP",
    }
    call = {
        "tool_id": "purchases.create", "resource_type": "purchase", "resource_id": "new", "arguments_digest": args_digest(purchase), "mandate_id": str(mid),
        "represented_principal_id": person, "reservation_id": held["reservation"], "value": {"amount": "12000.00", "currency": "GBP"},
    }  # fmt: skip
    with TestClient(app, base_url=ISS) as http:
        # no mandate: the gateway refuses before anything is granted
        refused = http.post(
            "/v1/machine/tool-calls:authorize",
            headers=headers,
            json={k: v for k, v in call.items() if k not in ("mandate_id", "reservation_id")},
        )
        assert refused.status_code == 403, refused.text
        granted = http.post("/v1/machine/tool-calls:authorize", headers=headers, json=call)
        assert granted.status_code == 200, granted.text
        before = asyncio.run(balance())
        done = http.post(
            "/v1/machine/tool-calls:execute",
            headers=headers,
            json={"grant": granted.json()["grant"], "arguments": purchase},
        )
        assert done.status_code == 200, done.text
        assert (
            done.json()["outcome"] == "EXECUTED"
            and done.json()["action"]["state"] == "EXECUTED"
            and done.json()["action"]["mandate_id"] == str(mid)
        )
        after = asyncio.run(balance())
        assert after != before  # the held capacity was committed, not left held
        rows = asyncio.run(_requests(owner_url, t))
        assert (
            len(rows) == 1
            and str(rows[0].mandate_id) == str(mid)
            and str(rows[0].on_behalf_of) == person
        )

        # invoices.approve with the bill's amount held on the mandate: the agent approves it, on the person's behalf
        approve = {"bill_id": held["bill"]}
        bill_call = {
            "tool_id": "invoices.approve", "resource_type": "invoice", "resource_id": held["bill"], "arguments_digest": args_digest(approve),
            "mandate_id": str(mid), "represented_principal_id": person, "reservation_id": held["bill_reservation"],
            "value": {"amount": "250.00", "currency": "GBP"},
        }  # fmt: skip
        g = http.post("/v1/machine/tool-calls:authorize", headers=headers, json=bill_call)
        assert g.status_code == 200, g.text
        ok = http.post(
            "/v1/machine/tool-calls:execute",
            headers=headers,
            json={"grant": g.json()["grant"], "arguments": approve},
        )
        assert ok.status_code == 200, ok.text
        assert ok.json()["outcome"] == "EXECUTED" and ok.json()["result"]["status"] == "APPROVED", (
            ok.json()
        )
        bill = asyncio.run(_bill(owner_url, held["bill"]))
        assert (
            bill.status == "APPROVED"
            and str(bill.approved_by) == agent
            and bill.approved_by_type == "AGENT"
        )
        assert str(bill.approved_on_behalf_of) == person
        why = asyncio.run(_approval_event(owner_url, held["bill"]))
        assert (
            why.actor_type == "AGENT" and "inside the agent's limit" in why.reason
        )  # a reviewer can see why the agent approved
        assert (
            why.data["findings"] == 0
            and why.data["agent_limit"]
            and why.data["mandate_id"]
            and why.data["amount"]
        )


async def _approval_event(owner_url: str, bill_id: str) -> Any:
    async with engine(owner_url) as eng, eng.begin() as c:
        return (
            await c.execute(
                text(
                    "SELECT actor_type, reason, data FROM agent.payable_bill_event WHERE bill_id = :b AND event = 'APPROVED'"
                ),
                {"b": uuid.UUID(bill_id)},
            )
        ).one()


async def _requests(owner_url: str, t: uuid.UUID) -> list[Any]:
    async with engine(owner_url) as eng, eng.begin() as c:
        return list(
            (
                await c.execute(
                    text(
                        "SELECT mandate_id, on_behalf_of FROM agent.purchase_request WHERE tenant_id = :t"
                    ),
                    {"t": t},
                )
            ).all()
        )


async def _bill(owner_url: str, bill_id: str) -> Any:
    async with engine(owner_url) as eng, eng.begin() as c:
        return (
            await c.execute(
                text(
                    "SELECT status, approved_by, approved_by_type, approved_on_behalf_of FROM agent.payable_bill WHERE bill_id = :b"
                ),
                {"b": uuid.UUID(bill_id)},
            )
        ).one()
