"""ZID-CP-WF06 KYB+ against a real database: UBO research leads stay quarantined until another person accepts each one (07.04, QA-20)."""

from __future__ import annotations

import asyncio
import uuid
from datetime import timedelta
from typing import Any

import pytest
from conftest import ctx, engine
from sqlalchemy import text
from test_kyb_company_pg import NOW, ROUTING, Applicant, Register, sign
from zid_db import tenant_transaction
from zid_platform.modules.organization.application import kyb as kyb_service
from zid_platform.modules.organization.application import ownership_service as ownership
from zid_platform.modules.organization.application import ubo_leads
from zid_platform.modules.organization.domain.ownership import OwnershipError

CITE = [{"source_ref": "ch:psc:00123456:2026-11-01", "issuer": "Companies House", "retrieved_at": "2026-11-20T10:00:00+00:00", "license": "OGL-3.0",
         "quote": "Ann holds 75% or more of the shares"}]  # fmt: skip


def uid() -> str:
    return str(uuid.uuid4())


def test_a_lead_reaches_the_graph_only_when_someone_else_accepts_it_and_an_uncited_one_never(rt_url: str) -> None:
    tenant, other, analyst, reviewer = uid(), uid(), uid(), uid()

    async def run() -> None:
        async with engine(rt_url) as eng:

            async def tx(fn: Any, t: str = tenant) -> Any:
                async with tenant_transaction(eng, ctx(t)) as c:
                    return await fn(c)

            case = await tx(lambda c: kyb_service.request_verification(
                c, tenant, applicant=Applicant("GB", "00123456", "Acme Widgets Limited"), requested_by=analyst, idempotency_key="key-lead-001",
                adapters={"companies-house": Register(NOW - timedelta(days=5))}, routing=ROUTING, sign=sign, now=NOW))  # fmt: skip
            await tx(lambda c: ownership.save(c, tenant, actor=analyst, target="T", entities=[{"id": "T", "kind": "COMPANY"}, {"id": "P", "kind": "COMPANY"}],
                                              links=[{"owner": "P", "owned": "T", "percent": "100", "evidenced": True, "sources": ["ch:t"]}],
                                              threshold="25", now=NOW))  # fmt: skip
            proposal = {"owner": "ann", "owned": "P", "owner_kind": "PERSON", "percent": "100"}

            def propose(cites: list[dict[str, str]], origin: str = "AI_ASSISTANT") -> Any:
                return tx(lambda c: ubo_leads.propose(c, tenant, actor=analyst, case_id=case.case_id, target="T", proposal=proposal, citations=cites,
                                                      origin=origin, model_version="research-1" if origin == "AI_ASSISTANT" else None, now=NOW))  # fmt: skip

            def decide(lead: str, who: str, accept: bool = True) -> Any:
                return tx(lambda c: ubo_leads.decide(c, tenant, actor=who, lead_id=lead, accept=accept, reason="checked against the PSC register", now=NOW))

            bare = await propose([])
            assert bare["status"] == "UNSUPPORTED"  # QA-20: an AI owner with nothing behind it never becomes an edge
            with pytest.raises(OwnershipError, match="LEAD_NOT_DECIDABLE"):
                await decide(bare["lead_id"], reviewer)
            with pytest.raises(OwnershipError, match="LEAD_ORIGIN_INVALID"):
                await tx(lambda c: ubo_leads.propose(c, tenant, actor=analyst, case_id=case.case_id, target="T", proposal=proposal, citations=CITE,
                                                     origin="AI_ASSISTANT", model_version=None, now=NOW))  # fmt: skip

            lead = await propose(CITE)
            assert lead["status"] == "QUARANTINED"
            with pytest.raises(OwnershipError, match="REVIEWER_IS_AUTHOR"):
                await decide(lead["lead_id"], analyst)
            done = await decide(lead["lead_id"], reviewer)
            assert done["status"] == "ACCEPTED" and done["graph_id"]
            version, links = (await tx(lambda c: c.execute(text("SELECT version, links FROM org.ownership_graph WHERE graph_id = :g"),
                                                            {"g": uuid.UUID(done["graph_id"])}))).one()  # fmt: skip
            assert version == 2
            added = next(link for link in links if link["owner"] == "ann")
            assert added["sources"] == ["ch:psc:00123456:2026-11-01", f"lead:{lead['lead_id']}"]  # 07.04 item 4: the edge points at its evidence and decision
            with pytest.raises(OwnershipError, match="LEAD_NOT_DECIDABLE"):
                await decide(lead["lead_id"], reviewer, accept=False)  # a decision is final

            rejected = await decide((await propose(CITE, origin="ANALYST"))["lead_id"], reviewer, accept=False)
            assert rejected["status"] == "REJECTED" and rejected["graph_id"] is None
            assert {x["status"] for x in await tx(lambda c: ubo_leads.leads(c, case.case_id))} == {"UNSUPPORTED", "ACCEPTED", "REJECTED"}

            # 07.05: the screening rollup's owners and statuses come from the recorded graph, not from a caller
            assert await tx(ownership.screening_owners) == [("ann", "NEEDS_CONFIRMATION")]
            assert await tx(ownership.screening_owners, t=other) is None
            with pytest.raises(OwnershipError, match="CASE_NOT_FOUND"):  # QA-08: another company cannot attach a lead to this case
                await tx(lambda c: ubo_leads.propose(c, other, actor=analyst, case_id=case.case_id, target="T", proposal=proposal, citations=CITE,
                                                     origin="ANALYST", model_version=None, now=NOW), t=other)  # fmt: skip

    asyncio.run(run())
