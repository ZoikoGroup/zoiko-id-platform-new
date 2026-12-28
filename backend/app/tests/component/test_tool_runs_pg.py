"""A person starts an agent on one of the platform's own tools (the operations agent), against PostgreSQL with real tokens.

What these hold: the person asks, the agent acts under its own identity (the action and its receipt are the agent's), the run names both; a tool that needs a mandate refuses without one
and holds capacity first; a refusal after the hold gives it back; an agent's own credential cannot start a run.
"""

from __future__ import annotations

import asyncio
import uuid
from datetime import UTC, datetime, timedelta
from decimal import Decimal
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
from zid_platform.modules.machine.infrastructure.machine_store import (
    save_agent,
    save_blueprint,
    save_tool,
)
from zid_platform.modules.machine.ports import agent_runs_between, key_agent_run
from zid_platform.modules.mandate.domain.ledger import Budget, MandateStatus
from zid_platform.modules.mandate.domain.subagent import MandateTerms
from zid_platform.modules.mandate.infrastructure.ledger_store import MandateRecord, create_mandate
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
    "payables.supplier.manage",
    "payables.policy.manage",
    "purchase.approve",
    "purchase.manage",
]


def uid() -> str:
    return str(uuid.uuid4())


def test_a_person_starts_an_agent_on_each_tool_and_both_are_on_the_record(
    rt_url: str, owner_url: str
) -> None:
    tenant, sponsor, operator, publisher, server, org, person, agent = (uid() for _ in range(8))
    t, cell, mid = uuid.UUID(tenant), uuid.UUID(CELL), uuid.uuid4()
    ring = KeyRing(LocalSigner("issuer-tool-runs"))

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
            tools = (
                ("evidence.lookup", "evidence.read", 1, SideEffect.NONE, False),
                ("invoices.approve", "invoice.approve", 2, SideEffect.REVERSIBLE, False),
                ("purchases.create", "purchase.create", 3, SideEffect.EXTERNAL_TRANSACTION, True),
                ("purchases.approve", "purchase.approve", 2, SideEffect.REVERSIBLE, True),
            )
            for tool_id, action, risk, effect, needs in tools:
                await save_tool(
                    c,
                    tenant,
                    Tool(
                        tool_id, "1", server, action, risk, effect, needs, False, ToolStatus.DRAFT
                    ),
                )
            await save_agent(
                c,
                AgentProfile(
                    agent,
                    tenant,
                    "bot-ops",
                    "bp",
                    "1",
                    publisher,
                    operator,
                    sponsor,
                    org,
                    "",
                    frozenset(
                        {
                            "evidence.lookup",
                            "invoices.approve",
                            "purchases.create",
                            "purchases.approve",
                        }
                    ),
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
                c,
                tenant,
                [person],
                ACTIONS,
                ["agent:*", "invoice:*", "supplier:*", "payables:*", "purchase:*"],
            )
            await create_mandate(
                c,
                MandateRecord(
                    mandate_id=mid, tenant_id=t, authority_grant_id=uuid.uuid4(), represented_principal_id=uuid.UUID(person), executor_principal_id=uuid.UUID(agent), purpose_id=uuid.uuid4(),
                    resource_scope_id=uuid.uuid4(), allowed_actions=("purchase.create", "invoice.approve", "purchase.approve"), budget=Budget(currency="GBP", value_limit=Decimal(50000)), home_cell_id=cell, status=MandateStatus.ACTIVE,
                    valid_from=now - timedelta(hours=1), valid_to=now + timedelta(days=1), created_by_principal_id=uuid.UUID(person),
                ),
                terms=MandateTerms(
                    mandate_id=str(mid), executor_principal_id=agent, represented_principal_id=person, purpose_id=str(uuid.uuid4()), actions=frozenset({"purchase.create", "invoice.approve", "purchase.approve"}),
                    resource_scope=frozenset({"purchase:*", "invoice:*"}), tools=frozenset({"purchases.create", "invoices.approve", "purchases.approve"}), jurisdictions=frozenset({"GB"}), valid_from=now - timedelta(hours=1),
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

    async def session_for(p: str, level: int) -> str:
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
                    level,
                    principal.security_revision,
                    1,
                    SessionStatus.ACTIVE,
                    now + timedelta(hours=8),
                ),
            )
        return sid

    asyncio.run(seed())
    sid = asyncio.run(
        session_for(person, 2)
    )  # fresh, so it counts as Z3 for the payables policy (R3)
    agent_sid = asyncio.run(session_for(agent, 2))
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
        subject=person,
        tenant_id=tenant,
        client_id="console",
        now=datetime.now(UTC),
        session_id=sid,
        scope=frozenset({"openid"}),
    )
    headers = {"Authorization": f"Bearer {tok}"}

    def start(tool_id: str, arguments: dict[str, Any], **extra: Any) -> Any:
        return http.post(
            f"/v1/machine/agents/{agent}/tool-runs",
            headers=headers,
            json={"tool_id": tool_id, "arguments": arguments, **extra},
        )

    with TestClient(app, base_url=ISS) as http:

        def add_bill(reference: str, amount: str, currency: str, **extra: Any) -> str:
            made = http.post(
                "/v1/machine/payables/bills",
                headers=headers,
                json={
                    "vendor": "Acme Supplies",
                    "reference": reference,
                    "amount": amount,
                    "currency": currency,
                    **extra,
                },
            )
            assert made.status_code == 201, made.text
            return str(made.json()["bill_id"])

        def run_on(bill_id: str) -> Any:
            return start(
                "invoices.approve",
                {"bill_id": bill_id},
                mandate_id=str(mid),
                represented_principal_id=person,
            )

        # without a mandate the tool does not run
        loose = add_bill("INV-8", "99.00", "GBP")
        refused_run = start("invoices.approve", {"bill_id": loose})
        assert (
            refused_run.status_code == 409
            and refused_run.json()["error"]["code"] == "TOOL_RUN_MANDATE_REQUIRED"
        ), refused_run.text

        # a bill from a supplier nobody verified goes to people, with the reasons; its maker cannot approve it
        sent = run_on(loose)
        assert sent.status_code == 200 and sent.json()["outcome"] == "FAILED", sent.text
        seen = http.get(f"/v1/machine/payables/bills/{loose}", headers=headers).json()
        assert seen["status"] == "AWAITING_APPROVAL", seen
        assert {c["code"] for c in seen["checks"]} >= {
            "SUPPLIER_NOT_LINKED",
            "CURRENCY_NOT_POLICY",
        }, seen
        own = http.post(
            f"/v1/machine/payables/bills/{loose}/approve",
            headers=headers,
            json={"expected_version": seen["version"]},
        )
        assert own.status_code == 403 and own.json()["error"]["code"] == "APPROVER_ADDED_BILL", (
            own.text
        )

        # a verified supplier, the company's currency, inside the agent's band: the agent approves under its mandate
        policy = http.put("/v1/machine/payables/policy", headers=headers, json={"currency": "GBP"})
        assert policy.status_code == 200, policy.text
        supplier = http.post(
            "/v1/machine/payables/suppliers",
            headers=headers,
            json={"name": "Acme Supplies", "country": "GB"},
        )
        assert supplier.status_code == 201, supplier.text
        sup = supplier.json()
        verified = http.post(
            f"/v1/machine/payables/suppliers/{sup['supplier_id']}/verify",
            headers=headers,
            json={
                "verification_ref": "Companies House 01234567",
                "expected_version": sup["version"],
            },
        )
        assert verified.status_code == 200, verified.text
        bill = add_bill(
            "INV-9", "120.00", "GBP", supplier_id=sup["supplier_id"]
        )  # not 99.00 again: that is a possible duplicate of INV-8
        approved = run_on(bill)
        assert approved.status_code == 200, approved.text
        body = approved.json()
        assert body["outcome"] == "EXECUTED" and body["started_by"] == person, body["result"][
            "checks"
        ]
        assert (
            body["action"]["agent_id"] == agent
        )  # the action is the agent's, the run names the person
        after = http.get(f"/v1/machine/payables/bills/{bill}", headers=headers).json()
        assert after["status"] == "APPROVED" and after["approved_by_type"] == "AGENT", after
        again = run_on(bill)
        assert again.status_code == 200 and again.json()["outcome"] == "FAILED"

        # above the agent's band (1000 by default) it goes to people even with a mandate
        big = add_bill("INV-10", "5000.00", "GBP", supplier_id=sup["supplier_id"])
        over = run_on(big)
        assert over.status_code == 200 and over.json()["outcome"] == "FAILED", over.text
        assert (
            http.get(f"/v1/machine/payables/bills/{big}", headers=headers).json()["status"]
            == "AWAITING_APPROVAL"
        )

        # the company's bill agent: one start by a person, one run for each waiting bill
        unset = http.post("/v1/machine/payables/bills/run-agent", headers=headers, json={})
        assert unset.status_code == 409 and unset.json()["error"]["code"] == "BILL_AGENT_NOT_SET", (
            unset.text
        )
        current = http.get("/v1/machine/payables/policy", headers=headers).json()
        chosen = http.put(
            "/v1/machine/payables/policy",
            headers=headers,
            json={
                "version": current["version"],
                "auto_run": {
                    "agent_id": agent,
                    "mandate_id": str(mid),
                    "represented_principal_id": person,
                },
            },
        )
        assert chosen.status_code == 200, chosen.text
        small = add_bill("INV-11", "130.00", "GBP", supplier_id=sup["supplier_id"])
        large = add_bill("INV-12", "4000.00", "GBP", supplier_id=sup["supplier_id"])
        batch = http.post("/v1/machine/payables/bills/run-agent", headers=headers, json={})
        assert batch.status_code == 200, batch.text
        done = batch.json()
        by_bill = {r["bill_id"]: r for r in done["runs"]}
        assert by_bill[small]["outcome"] == "EXECUTED", done
        assert by_bill[large]["sent_to_people"] is True, done
        assert done["approved"] == 1 and done["sent_to_people"] == 1 and done["not_run"] == 0, done
        assert (
            http.get(f"/v1/machine/payables/bills/{small}", headers=headers).json()["status"]
            == "APPROVED"
        )
        named = http.post(
            "/v1/machine/payables/bills/run-agent",
            headers=headers,
            json={"bill_ids": [small, "not-a-bill"]},
        )
        assert named.status_code == 200, named.text
        assert [r["error"] for r in named.json()["runs"]] == [
            "BILL_NOT_WAITING",
            "ARGUMENT_INVALID",
        ]

        # CR-191: with "run as soon as a bill is ready" on, adding a bill runs the agent in the same request, under the person who added it
        current = http.get("/v1/machine/payables/policy", headers=headers).json()
        assert current["auto_run_on_ready"] is False and current["add_read_bills"] is False
        on = http.put(
            "/v1/machine/payables/policy",
            headers=headers,
            json={"version": current["version"], "auto_run_on_ready": True},
        )
        assert on.status_code == 200 and on.json()["auto_run_on_ready"] is True, on.text
        quick = http.post(
            "/v1/machine/payables/bills",
            headers=headers,
            json={
                "vendor": "Acme Supplies",
                "reference": "INV-13",
                "amount": "140.00",
                "currency": "GBP",
                "supplier_id": sup["supplier_id"],
            },
        )
        assert quick.status_code == 201, quick.text
        assert (
            quick.json()["status"] == "APPROVED" and quick.json()["agent_run"]["approved"] is True
        ), quick.json()
        heavy = http.post(
            "/v1/machine/payables/bills",
            headers=headers,
            json={
                "vendor": "Acme Supplies",
                "reference": "INV-14",
                "amount": "4500.00",
                "currency": "GBP",
                "supplier_id": sup["supplier_id"],
            },
        )
        assert heavy.status_code == 201, heavy.text
        assert (
            heavy.json()["status"] == "AWAITING_APPROVAL"
            and heavy.json()["agent_run"]["sent_to_people"] is True
        ), heavy.json()

        # an upload becomes a bill only with every field read and a known supplier; otherwise it stays a suggestion
        from zid_platform.modules.machine.api.payables import _add_read_bill

        async def read_bills() -> list[Any]:
            async with engine(rt_url) as eng, tenant_transaction(eng, ctx(tenant)) as c:
                part = {"document_id": uid(), "duplicate": False, "read_fields": ["amount", "currency", "vendor"],
                        "suggested": {"vendor": "Acme Supplies", "amount": "10.00", "currency": "GBP"}}  # fmt: skip
                stranger = {**part, "read_fields": ["amount", "currency", "reference", "vendor"],
                            "suggested": {**part["suggested"], "vendor": "Nobody Ltd", "reference": "X-1"}}  # fmt: skip
                twice = {**stranger, "duplicate": True}
                return [await _add_read_bill(c, tenant, d, person) for d in (part, stranger, twice)]

        assert asyncio.run(read_bills()) == [None, None, None]

        # the daily summary: one event for the company with what its agent did, and the period moves on
        from zid_platform.modules.machine.application.payables_summary import send_due

        async def summarise(at: datetime) -> tuple[dict[str, Any], list[Any]]:
            async with engine(owner_url) as eng, eng.begin() as c:
                await c.execute(
                    text(
                        "UPDATE agent.payables_policy SET agent_summary_through = :s WHERE tenant_id = :t"
                    ),
                    {"s": at - timedelta(days=2), "t": t},
                )
                out = await send_due(c, at)
                again = await send_due(c, at)  # the same period is never summarised twice
                assert again["summaries"] == 0, again
                rows = (
                    await c.execute(
                        text(
                            "SELECT payload FROM events.outbox_event WHERE tenant_id = :t AND event_type LIKE '%payables.agent.daily_summary%'"
                        ),
                        {"t": t},
                    )
                ).all()
                return out, [r.payload for r in rows]

        result, events = asyncio.run(summarise(datetime.now(UTC) + timedelta(minutes=1)))
        assert result["summaries"] >= 1 and len(events) == 1, (result, events)
        assert events[0]["approved"] >= 3 and events[0]["sent_to_people"] >= 2, events[0]
        assert events[0]["approved_totals"].startswith("GBP "), events[0]

        looked = start("evidence.lookup", {"target_type": "agent", "target_ref": agent})
        assert looked.status_code == 200 and looked.json()["outcome"] == "EXECUTED", looked.text

        purchase = {
            "vendor": "Acme Supplies",
            "description": "Ten laptops",
            "amount": "12000.00",
            "currency": "GBP",
        }
        no_mandate = start("purchases.create", purchase)
        assert (
            no_mandate.status_code == 409
            and no_mandate.json()["error"]["code"] == "TOOL_RUN_MANDATE_REQUIRED"
        ), no_mandate.text
        bought = start(
            "purchases.create", purchase, mandate_id=str(mid), represented_principal_id=person
        )
        assert bought.status_code == 200, bought.text
        assert bought.json()["outcome"] == "EXECUTED" and bought.json()["action"][
            "mandate_id"
        ] == str(mid)
        too_much = start(
            "purchases.create",
            {**purchase, "amount": "999999.00"},
            mandate_id=str(mid),
            represented_principal_id=person,
        )
        assert too_much.status_code in (409, 422), (
            too_much.text
        )  # the mandate cannot cover it: nothing is held, nothing runs

        runs = http.get("/v1/machine/tool-runs", headers=headers).json()["runs"]
        assert (
            len(runs) == 10  # 8, plus the two automatic runs when bills were added (CR-191)
            and {r["agent_id"] for r in runs} == {agent}
            and {r["started_by"] for r in runs} == {person}
        )
        # an agent's own credential cannot start a run
        atok = issue_access_token(
            ring,
            issuer=ISS,
            audience=AUD,
            subject=agent,
            tenant_id=tenant,
            client_id="agent-runtime",
            now=datetime.now(UTC),
            session_id=agent_sid,
            scope=frozenset({"workload"}),
        )
        refused = http.post(
            f"/v1/machine/agents/{agent}/tool-runs",
            headers={"Authorization": f"Bearer {atok}"},
            json={
                "tool_id": "evidence.lookup",
                "arguments": {"target_type": "agent", "target_ref": agent},
            },
        )
        assert refused.status_code == 403

        # the purchase agent (CR-208): a person asks; up to the company's limit the agent approves, anything else waits for another person
        def ask(amount: str, vendor: str = "Acme Supplies", what: str = "Printer paper") -> Any:
            made = http.post(
                "/v1/machine/payables/orders",
                headers=headers,
                json={"vendor": vendor, "description": what, "amount": amount, "currency": "GBP"},
            )
            assert made.status_code == 201, made.text
            return made.json()

        assert ask("10.00")["status"] == "REQUESTED"  # no purchase agent chosen yet
        saved = http.put(
            "/v1/machine/payables/policy",
            headers=headers,
            json={
                "purchase_run": {
                    "agent_id": agent,
                    "mandate_id": str(mid),
                    "represented_principal_id": person,
                    "limit": "500.00",
                }
            },
        )
        assert saved.status_code == 200 and saved.json()["purchase_run"]["limit"] == "500.00", (
            saved.text
        )

        small = ask("450.00")
        assert small["status"] == "APPROVED" and small["approved_by"] == agent, small
        assert small["agent_run"]["approved"] is True

        large = ask("900.00")
        assert large["status"] == "REQUESTED" and large["agent_run"]["approved"] is False, large
        assert "above the agent's limit" in " ".join(large["agent_run"]["checks"])
        mine = http.post(
            f"/v1/machine/payables/orders/{large['request_id']}/approve",
            headers=headers,
            json={"expected_version": large["version"]},
        )
        assert mine.json()["error"]["code"] == "APPROVER_REQUESTED_ORDER", mine.text

        assert "recently" in " ".join(ask("450.00")["agent_run"]["checks"])
        assert "supplier list" in " ".join(ask("20.00", vendor="Nobody Ltd")["agent_run"]["checks"])

        # each run keeps its final result, which is what Governance shows
        results = {
            r["result"].split(":")[0]
            for r in http.get("/v1/machine/tool-runs", headers=headers).json()["runs"]
        }
        assert {"bill", "request", "SENT_TO_PEOPLE"} <= results, results

        # the Usage page: the agent's runs this month and how much of its mandate limit is used
        used = http.get(
            f"/v1/machine/agent-usage?month={datetime.now(UTC):%Y-%m}", headers=headers
        ).json()["agents"]
        assert used[0]["agent_id"] == agent and used[0]["runs"] >= 3, used
        assert (
            used[0]["limits"][0]["limit"] == "50000.00"
            and float(used[0]["limits"][0]["used"]) >= 570
        ), used

        # the audit agent (CR-208): checks an approved item's trail on request, and by itself right after an approval
        chosen = http.put(
            "/v1/machine/payables/policy", headers=headers, json={"audit_run": {"agent_id": agent}}
        )
        assert chosen.status_code == 200 and chosen.json()["audit_run"]["agent_id"] == agent, (
            chosen.text
        )
        for path in (f"bills/{bill}", f"orders/{small['request_id']}"):
            checked = http.post(f"/v1/machine/payables/{path}/audit", headers=headers, json={})
            assert checked.status_code == 200 and checked.json()["passed"] is True, checked.text
        fresh = ask("75.00")
        assert fresh["status"] == "APPROVED", fresh
        assert "AUDIT_PASSED" in [e["event"] for e in fresh["history"]], fresh["history"]
        unapproved = http.post(
            f"/v1/machine/payables/orders/{large['request_id']}/audit", headers=headers, json={}
        )
        assert unapproved.json()["error"]["code"] == "NOT_APPROVED_YET", unapproved.text

    # every run the platform made for an agent counts as one machine grant, once, and the repair source sees the same runs
    async def counted() -> tuple[list[str], list[str]]:
        async with engine(rt_url) as eng, tenant_transaction(eng, ctx(tenant)) as c:
            keys = (
                (
                    await c.execute(
                        text(
                            "SELECT deduplication_key FROM commercial.billable_event WHERE meter_id = 'M2M_GRANT'"
                        )
                    )
                )
                .scalars()
                .all()
            )
            runs = await agent_runs_between(
                c, datetime.now(UTC) - timedelta(days=1), datetime.now(UTC) + timedelta(days=1)
            )
        return sorted(keys), sorted(key_agent_run(rid) for rid, _ in runs)

    keys, runs = asyncio.run(counted())
    assert keys and keys == runs
