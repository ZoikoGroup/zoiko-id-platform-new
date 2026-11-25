"""ZID-CP-WF06 KYB+ against a real database: UBO research leads stay quarantined until another person accepts each one (07.04, QA-20)."""

from __future__ import annotations

import asyncio
import uuid
from datetime import timedelta
from typing import Any

import pytest
from conftest import ctx, engine
from sqlalchemy import text
from test_kyb_company_pg import NOW, ROUTING, Applicant, Register, people, screening, sign  # noqa: F401  (fixtures)
from zid_db import tenant_transaction
from zid_platform.modules.organization.application import authority_documents, ubo_leads
from zid_platform.modules.organization.application import kyb as kyb_service
from zid_platform.modules.organization.application import kyb_company as company
from zid_platform.modules.organization.application import ownership_service as ownership
from zid_platform.modules.organization.domain.kyb_mandate import MandateError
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


def test_a_mandate_rests_on_a_verified_document_never_reaches_beyond_it_and_falls_with_it(rt_url: str, people: set[str], screening: dict[str, str]) -> None:  # noqa: F811
    """07.06 / QA-31 to QA-33: the document names the persons, acts, quorum and end; a mandate that cites it inherits them and is revoked with it."""
    tenant, recorder, checker, alice, bob, carol = (uid() for _ in range(6))
    people.update({alice, bob})

    async def run() -> None:
        async with engine(rt_url) as eng:

            async def tx(fn: Any) -> Any:
                async with tenant_transaction(eng, ctx(tenant)) as c:
                    return await fn(c)

            case = await tx(lambda c: kyb_service.request_verification(
                c, tenant, applicant=Applicant("GB", "00123456", "Acme Widgets Limited"), requested_by=recorder, idempotency_key="key-auth-001",
                adapters={"companies-house": Register(NOW - timedelta(days=5))}, routing=ROUTING, sign=sign, now=NOW))  # fmt: skip
            doc = await tx(lambda c: authority_documents.record(
                c, tenant, recorder=recorder, case_id=case.case_id, kind="BOARD_RESOLUTION", issuer_class="DOCUMENT_REVIEWED", source_ref="minutes 2026-11-02",
                proof_id=None, document_hash=None, persons=[alice, bob], powers=["SIGN_AGREEMENT"], signers_required=2,
                effective_from=NOW - timedelta(days=1), expires_at=NOW + timedelta(days=30), now=NOW))  # fmt: skip
            assert doc["state"] == "PENDING_VERIFICATION" and any("2 of the named persons" in x for x in doc["limitations"])

            def mandate(person: str, powers: list[str]) -> Any:
                return tx(lambda c: company.record_mandate(
                    c, tenant, person=person, recorder=recorder, role="DIRECTOR", source="BOARD_MINUTE", powers=powers, valid_from=NOW, valid_to=None,
                    evidence_ref="minutes 2026-11-02", authority_document_id=doc["document_id"], now=NOW))  # fmt: skip

            with pytest.raises(MandateError, match="AUTHORITY_DOCUMENT_NOT_ACTIVE"):
                await mandate(alice, ["SIGN_AGREEMENT"])  # nothing rests on an unverified document
            with pytest.raises(MandateError, match="VERIFIER_IS_RECORDER"):
                await tx(lambda c: authority_documents.verify(c, tenant, verifier=recorder, document_id=doc["document_id"], now=NOW))
            await tx(lambda c: authority_documents.verify(c, tenant, verifier=checker, document_id=doc["document_id"], now=NOW))
            with pytest.raises(MandateError, match="MANDATE_PERSON_NOT_IN_DOCUMENT"):
                await mandate(carol, ["SIGN_AGREEMENT"])  # a verified but unrelated person cannot sign for the company
            with pytest.raises(MandateError, match="MANDATE_BEYOND_DOCUMENT"):
                await mandate(alice, ["SIGN_AGREEMENT", "AUTHORIZE_PAYMENT"])  # QA-33: no broader scope than the root
            mid = await mandate(alice, ["SIGN_AGREEMENT"])
            row = (await tx(lambda c: c.execute(text("SELECT valid_to, signers_required, second_signatory_required FROM org.kyb_mandate WHERE mandate_id = :m"),
                                                {"m": uuid.UUID(mid)}))).one()  # fmt: skip
            assert row.valid_to == NOW + timedelta(days=30) and row.signers_required == 2 and row.second_signatory_required  # QA-31: one signer is not enough

            gone = await tx(lambda c: authority_documents.withdraw(c, tenant, actor=checker, document_id=doc["document_id"], reason="board rescinded the resolution", now=NOW))
            assert gone["state"] == "WITHDRAWN" and gone["mandates_revoked"] == 1  # QA-32: revoked board authority takes the mandate with it
            revoked = (await tx(lambda c: c.execute(text("SELECT revoked_at FROM org.kyb_mandate WHERE mandate_id = :m"), {"m": uuid.UUID(mid)}))).scalar()
            assert revoked is not None

    asyncio.run(run())
