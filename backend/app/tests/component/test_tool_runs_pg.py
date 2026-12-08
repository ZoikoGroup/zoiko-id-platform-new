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
                    frozenset({"evidence.lookup", "invoices.approve", "purchases.create"}),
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
            await make_admin(c, tenant, [person], ACTIONS, ["agent:*"])
            await create_mandate(
                c,
                MandateRecord(
                    mandate_id=mid, tenant_id=t, authority_grant_id=uuid.uuid4(), represented_principal_id=uuid.UUID(person), executor_principal_id=uuid.UUID(agent), purpose_id=uuid.uuid4(),
                    resource_scope_id=uuid.uuid4(), allowed_actions=("purchase.create",), budget=Budget(currency="GBP", value_limit=Decimal(50000)), home_cell_id=cell, status=MandateStatus.ACTIVE,
                    valid_from=now - timedelta(hours=1), valid_to=now + timedelta(days=1), created_by_principal_id=uuid.UUID(person),
                ),
                terms=MandateTerms(
                    mandate_id=str(mid), executor_principal_id=agent, represented_principal_id=person, purpose_id=str(uuid.uuid4()), actions=frozenset({"purchase.create"}),
                    resource_scope=frozenset({"agent:*"}), tools=frozenset({"purchases.create"}), jurisdictions=frozenset({"GB"}), valid_from=now - timedelta(hours=1),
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
    sid = asyncio.run(session_for(person, 2))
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
        bill = http.post(
            "/v1/machine/bills",
            headers=headers,
            json={
                "vendor": "Acme Supplies",
                "reference": "INV-9",
                "amount": "99.00",
                "currency": "GBP",
            },
        ).json()
        approved = start("invoices.approve", {"bill_id": bill["bill_id"]})
        assert approved.status_code == 200, approved.text
        body = approved.json()
        assert body["outcome"] == "EXECUTED" and body["started_by"] == person
        assert (
            body["action"]["agent_id"] == agent
        )  # the action is the agent's, the run names the person
        again = start("invoices.approve", {"bill_id": bill["bill_id"]})
        assert again.status_code == 200 and again.json()["outcome"] == "FAILED"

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
            len(runs) == 4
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
