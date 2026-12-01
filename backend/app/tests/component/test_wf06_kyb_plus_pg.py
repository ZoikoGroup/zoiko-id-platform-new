# ruff: noqa: F811 -- the `people` and `screening` fixtures are redefined as test parameters on purpose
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


def test_a_lead_reaches_the_graph_only_when_someone_else_accepts_it_and_an_uncited_one_never(
    rt_url: str,
) -> None:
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
                return tx(
                    lambda c: ubo_leads.decide(
                        c,
                        tenant,
                        actor=who,
                        lead_id=lead,
                        accept=accept,
                        reason="checked against the PSC register",
                        now=NOW,
                    )
                )

            bare = await propose([])
            assert (
                bare["status"] == "UNSUPPORTED"
            )  # QA-20: an AI owner with nothing behind it never becomes an edge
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
            assert added["sources"] == [
                "ch:psc:00123456:2026-11-01",
                f"lead:{lead['lead_id']}",
            ]  # 07.04 item 4: the edge points at its evidence and decision
            with pytest.raises(OwnershipError, match="LEAD_NOT_DECIDABLE"):
                await decide(lead["lead_id"], reviewer, accept=False)  # a decision is final

            rejected = await decide(
                (await propose(CITE, origin="ANALYST"))["lead_id"], reviewer, accept=False
            )
            assert rejected["status"] == "REJECTED" and rejected["graph_id"] is None
            assert {x["status"] for x in await tx(lambda c: ubo_leads.leads(c, case.case_id))} == {
                "UNSUPPORTED",
                "ACCEPTED",
                "REJECTED",
            }

            # 07.05: the screening rollup's owners and statuses come from the recorded graph, not from a caller
            assert await tx(ownership.screening_owners) == [("ann", "NEEDS_CONFIRMATION")]
            assert await tx(ownership.screening_owners, t=other) is None
            with pytest.raises(
                OwnershipError, match="CASE_NOT_FOUND"
            ):  # QA-08: another company cannot attach a lead to this case
                await tx(lambda c: ubo_leads.propose(c, other, actor=analyst, case_id=case.case_id, target="T", proposal=proposal, citations=CITE,
                                                     origin="ANALYST", model_version=None, now=NOW), t=other)  # fmt: skip

    asyncio.run(run())


def test_a_mandate_rests_on_a_verified_document_never_reaches_beyond_it_and_falls_with_it(
    rt_url: str,
    people: set[str],
    screening: dict[str, str],
) -> None:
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
            assert doc["state"] == "PENDING_VERIFICATION" and any(
                "2 of the named persons" in x for x in doc["limitations"]
            )

            def mandate(person: str, powers: list[str]) -> Any:
                return tx(lambda c: company.record_mandate(
                    c, tenant, person=person, recorder=recorder, role="DIRECTOR", source="BOARD_MINUTE", powers=powers, valid_from=NOW, valid_to=None,
                    evidence_ref="minutes 2026-11-02", authority_document_id=doc["document_id"], now=NOW))  # fmt: skip

            with pytest.raises(MandateError, match="AUTHORITY_DOCUMENT_NOT_ACTIVE"):
                await mandate(alice, ["SIGN_AGREEMENT"])  # nothing rests on an unverified document
            with pytest.raises(MandateError, match="VERIFIER_IS_RECORDER"):
                await tx(
                    lambda c: authority_documents.verify(
                        c, tenant, verifier=recorder, document_id=doc["document_id"], now=NOW
                    )
                )
            await tx(
                lambda c: authority_documents.verify(
                    c, tenant, verifier=checker, document_id=doc["document_id"], now=NOW
                )
            )
            with pytest.raises(MandateError, match="MANDATE_PERSON_NOT_IN_DOCUMENT"):
                await mandate(
                    carol, ["SIGN_AGREEMENT"]
                )  # a verified but unrelated person cannot sign for the company
            with pytest.raises(MandateError, match="MANDATE_BEYOND_DOCUMENT"):
                await mandate(
                    alice, ["SIGN_AGREEMENT", "AUTHORIZE_PAYMENT"]
                )  # QA-33: no broader scope than the root
            mid = await mandate(alice, ["SIGN_AGREEMENT"])
            row = (await tx(lambda c: c.execute(text("SELECT valid_to, signers_required, second_signatory_required FROM org.kyb_mandate WHERE mandate_id = :m"),
                                                {"m": uuid.UUID(mid)}))).one()  # fmt: skip
            assert (
                row.valid_to == NOW + timedelta(days=30)
                and row.signers_required == 2
                and row.second_signatory_required
            )  # QA-31: one signer is not enough

            gone = await tx(
                lambda c: authority_documents.withdraw(
                    c,
                    tenant,
                    actor=checker,
                    document_id=doc["document_id"],
                    reason="board rescinded the resolution",
                    now=NOW,
                )
            )
            assert (
                gone["state"] == "WITHDRAWN" and gone["mandates_revoked"] == 1
            )  # QA-32: revoked board authority takes the mandate with it
            revoked = (
                await tx(
                    lambda c: c.execute(
                        text("SELECT revoked_at FROM org.kyb_mandate WHERE mandate_id = :m"),
                        {"m": uuid.UUID(mid)},
                    )
                )
            ).scalar()
            assert revoked is not None

    asyncio.run(run())


def test_a_mandate_use_is_exact_and_concurrent_calls_never_pass_the_cap(rt_url: str, people: set[str], screening: dict[str, str],
                                                                        monkeypatch: pytest.MonkeyPatch) -> None:  # fmt: skip
    """08.2 / QA-35 to QA-40: scope, currency, ceiling, quorum on the exact terms, an atomic cumulative cap and idempotent replay."""
    from types import SimpleNamespace

    from zid_platform.modules.organization.application import kyb_assessment, mandate_authority

    tenant, recorder, cosigner, alice = (uid() for _ in range(4))
    people.add(alice)

    async def run() -> None:
        async with engine(rt_url) as eng:

            async def tx(fn: Any) -> Any:
                async with tenant_transaction(eng, ctx(tenant)) as c:
                    return await fn(c)

            await tx(lambda c: kyb_service.request_verification(
                c, tenant, applicant=Applicant("GB", "00123456", "Acme Widgets Limited"), requested_by=recorder, idempotency_key="key-use-0001",
                adapters={"companies-house": Register(NOW - timedelta(days=5))}, routing=ROUTING, sign=sign, now=NOW))  # fmt: skip
            mid = await tx(lambda c: company.record_mandate(
                c, tenant, person=alice, recorder=recorder, role="DIRECTOR", source="BOARD_MINUTE", powers=["AUTHORIZE_PAYMENT"], valid_from=NOW - timedelta(hours=1),
                valid_to=None, evidence_ref="minutes", max_each_minor=1000, max_cumulative_minor=5000, currency="USD", now=NOW))  # fmt: skip

            def use(
                key: str,
                amount: int = 1000,
                currency: str = "USD",
                action: str = "AUTHORIZE_PAYMENT",
            ) -> Any:
                return tx(lambda c: mandate_authority.authorize(c, tenant, actor=alice, mandate_id=mid, action=action, amount_minor=amount,
                                                                currency=currency, resource="invoice-1", idempotency_key=key, now=NOW))  # fmt: skip

            assert (
                (await use("key-00000001"))["reason"] == "COMPANY_CLAIMS_INSUFFICIENT"
            )  # the grade decides first; nothing is inferred from a badge

            async def granted(*_a: Any, **_k: Any) -> Any:
                return SimpleNamespace(actions=frozenset({"AUTHORIZE_PAYMENT", "SIGN_AGREEMENT"}))

            monkeypatch.setattr(kyb_assessment, "allowed", granted)
            assert (await use("key-00000002"))[
                "reason"
            ] == "QUORUM_NOT_MET"  # payments always need a second signatory
            terms = (
                await tx(
                    lambda c: c.execute(
                        text("SELECT terms_hash FROM org.kyb_mandate WHERE mandate_id = :m"),
                        {"m": uuid.UUID(mid)},
                    )
                )
            ).scalar()
            await tx(
                lambda c: company.cosign_mandate(
                    c, tenant, mid, cosigner=cosigner, terms_hash="0" * 64, now=NOW
                )
            )
            assert (await use("key-00000003"))[
                "reason"
            ] == "QUORUM_NOT_MET"  # QA-36: a signature on other terms does not count
            await tx(lambda c: c.execute(text("INSERT INTO org.kyb_mandate_cosign (cosign_id, tenant_id, mandate_id, cosigner, terms_hash) VALUES (:i, :t, :m, :c, :h)"),
                                         {"i": uuid.uuid4(), "t": uuid.UUID(tenant), "m": uuid.UUID(mid), "c": uuid.UUID(uid()), "h": terms}))  # fmt: skip
            assert (await use("key-00000004", action="SIGN_AGREEMENT"))[
                "reason"
            ] == "ACTION_OUT_OF_SCOPE"  # QA-37
            assert (await use("key-00000005", currency="EUR"))[
                "reason"
            ] == "CURRENCY_MISMATCH"  # QA-39
            assert (await use("key-00000006", amount=1001))["reason"] == "OVER_PER_USE_CEILING"

            results = await asyncio.gather(
                *(use(f"key-conc-{i:04d}") for i in range(20))
            )  # QA-35: 20 concurrent uses of 1000 against a cap of 5000
            assert sum(r["decision"] == "ALLOW" for r in results) == 5
            assert sum(r.get("reason") == "OVER_CUMULATIVE_CAP" for r in results) == 15
            again = await use("key-conc-0000")
            assert (
                again["decision"] == "ALLOW" or again["reason"] == "OVER_CUMULATIVE_CAP"
            )  # QA-40: a replay is the first answer, never a new charge
            used = (await tx(lambda c: c.execute(text("SELECT coalesce(sum(amount_minor), 0) FROM org.kyb_mandate_use WHERE mandate_id = :m"),
                                                 {"m": uuid.UUID(mid)}))).scalar()  # fmt: skip
            assert used == 5000

    asyncio.run(run())


def test_each_claim_is_finalized_on_its_own_by_a_second_person_and_a_stale_signoff_never_lands(
    rt_url: str,
) -> None:
    """07.08 / QA-24, QA-26, QA-27: claims are decided apart; maker is never checker; new evidence or a newer finalization makes a sign-off stale."""
    from zid_platform.modules.organization.application import claim_decisions as cd

    tenant, maker, checker = uid(), uid(), uid()

    async def run() -> None:
        async with engine(rt_url) as eng:

            async def tx(fn: Any) -> Any:
                async with tenant_transaction(eng, ctx(tenant)) as c:
                    return await fn(c)

            case = await tx(lambda c: kyb_service.request_verification(
                c, tenant, applicant=Applicant("GB", "00123456", "Acme Widgets Limited"), requested_by=maker, idempotency_key="key-claim-001",
                adapters={"companies-house": Register(NOW - timedelta(days=5))}, routing=ROUTING, sign=sign, now=NOW))  # fmt: skip

            def propose(claim: str, state: str, version: int, at: Any = NOW) -> Any:
                return tx(lambda c: cd.propose(c, tenant, maker=maker, case_id=case.case_id, claim=claim, state=state, reason_codes=["REGISTRY_EXACT_MATCH"],
                                               rationale="exact number and name on the register, active", evidence_refs=["ev:ch:1"],
                                               policy_version="kyb_uk_1", expected_version=version, now=at))  # fmt: skip

            def check(d: str, who: str, ok: bool = True) -> Any:
                return tx(
                    lambda c: cd.check(
                        c, tenant, checker=who, decision_id=d, finalize=ok, note="", now=NOW
                    )
                )

            with pytest.raises(MandateError, match="CLAIM_STATE_INVALID"):
                await propose("AUTHORITY", "REGISTRY_MATCHED", 0)  # each family has its own states
            p = await propose("LEGAL_EXISTENCE", "REGISTRY_MATCHED", 0, NOW + timedelta(minutes=1))
            assert (await tx(lambda c: cd.claims(c, case.case_id)))["claims"]["LEGAL_EXISTENCE"][
                "state"
            ] == "NOT_DECIDED"  # QA-26: a proposal is not a result
            with pytest.raises(MandateError, match="CHECKER_IS_MAKER"):
                await check(p["decision_id"], maker)  # QA-24
            done = await check(p["decision_id"], checker)
            assert done["status"] == "FINALIZED"
            view = (await tx(lambda c: cd.claims(c, case.case_id)))["claims"]
            assert (
                view["LEGAL_EXISTENCE"]["state"] == "REGISTRY_MATCHED"
                and view["AUTHORITY"]["state"] == "NOT_DECIDED"
            )  # never all at once
            events = (
                await tx(
                    lambda c: c.execute(
                        text(
                            "SELECT event_type FROM events.outbox_event WHERE event_type LIKE '%kyb.claim.finalized%'"
                        )
                    )
                )
            ).all()
            assert len(events) == 1

            a = await propose("LEGAL_EXISTENCE", "STALE", 1, NOW + timedelta(minutes=2))
            b = await propose("LEGAL_EXISTENCE", "CONFLICT", 1, NOW + timedelta(minutes=2))
            await check(a["decision_id"], checker)
            with pytest.raises(MandateError, match="CLAIM_VERSION_STALE"):
                await check(
                    b["decision_id"], checker
                )  # 07.08 item 4: built on version 1, but version 2 was finalized meanwhile
            assert (await check(b["decision_id"], checker, ok=False))["status"] == "RETURNED"

            old = await propose(
                "OWNERSHIP_CONTROL", "PARTIAL", 0, NOW - timedelta(days=30)
            )  # evidence (the case) arrived after this proposal
            with pytest.raises(MandateError, match="EVIDENCE_CHANGED_SINCE_PROPOSAL"):
                await check(old["decision_id"], checker)  # QA-27

    asyncio.run(run())


def test_an_authority_credential_is_issued_only_from_approved_proof_and_the_verifier_never_overstates_it(
    rt_url: str,
    people: set[str],
    screening: dict[str, str],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """07.09 / 07.10 / QA-42 to QA-47: issuance gates, nonce replay, scope, stale status is UNKNOWN, revoked fails though the signature holds."""
    from zid_crypto import KeyRing, LocalSigner
    from zid_platform.modules.organization.application import authority_credentials as ac
    from zid_platform.modules.organization.application import claim_decisions as cd
    from zid_platform.modules.organization.application import kyb_market_policy

    tenant, recorder, checker, alice, bob = (uid() for _ in range(5))
    people.update({alice, bob})
    ring, forger = KeyRing(LocalSigner("authority-test")), KeyRing(LocalSigner("authority-test"))

    async def run() -> None:
        async with engine(rt_url) as eng:

            async def tx(fn: Any) -> Any:
                async with tenant_transaction(eng, ctx(tenant)) as c:
                    return await fn(c)

            case = await tx(lambda c: kyb_service.request_verification(
                c, tenant, applicant=Applicant("GB", "00123456", "Acme Widgets Limited"), requested_by=recorder, idempotency_key="key-cred-001",
                adapters={"companies-house": Register(NOW - timedelta(days=5))}, routing=ROUTING, sign=sign, now=NOW))  # fmt: skip
            doc = await tx(lambda c: authority_documents.record(
                c, tenant, recorder=recorder, case_id=case.case_id, kind="POWER_OF_ATTORNEY", issuer_class="NOTARIZED", source_ref="poa 2026-11-01",
                proof_id=None, document_hash="a" * 64, persons=[alice], powers=["AUTHORIZE_PAYMENT"], signers_required=1,
                effective_from=NOW - timedelta(days=1), expires_at=NOW + timedelta(days=60), now=NOW))  # fmt: skip
            await tx(
                lambda c: authority_documents.verify(
                    c, tenant, verifier=checker, document_id=doc["document_id"], now=NOW
                )
            )
            mid = await tx(lambda c: company.record_mandate(
                c, tenant, person=alice, recorder=recorder, role="AGENT", source="POWER_OF_ATTORNEY", powers=["AUTHORIZE_PAYMENT"], valid_from=NOW,
                valid_to=None, evidence_ref="poa", authority_document_id=doc["document_id"], max_each_minor=500000, max_cumulative_minor=2000000,
                currency="USD", now=NOW))  # fmt: skip
            terms = (
                await tx(
                    lambda c: c.execute(
                        text("SELECT terms_hash FROM org.kyb_mandate WHERE mandate_id = :m"),
                        {"m": uuid.UUID(mid)},
                    )
                )
            ).scalar()
            await tx(
                lambda c: company.cosign_mandate(
                    c, tenant, mid, cosigner=bob, terms_hash=terms, now=NOW
                )
            )

            def issue() -> Any:
                return tx(lambda c: ac.issue(c, tenant, actor=recorder, mandate_id=mid, sign=lambda p, typ: ring.sign(p, typ=typ), key_id="k1",
                                             issuer="urn:zoiko-id:issuer:authority:test", now=NOW))  # fmt: skip

            with pytest.raises(MandateError, match="MARKET_PACK_NOT_PUBLISHED"):
                await issue()  # 07.12 item 1

            async def published(*_a: Any, **_k: Any) -> Any:
                return ("hash", object())

            monkeypatch.setattr(kyb_market_policy, "pack_for", published)
            with pytest.raises(MandateError, match="CLAIM_NOT_APPROVED"):
                await issue()  # no credential before a second person finalizes the authority claim
            p = await tx(lambda c: cd.propose(c, tenant, maker=recorder, case_id=case.case_id, claim="AUTHORITY", state="APPROVED_FOR_ACTION",
                                              reason_codes=["POA_NOTARIZED"], rationale="notarized power of attorney, quorum co-signed",
                                              evidence_refs=[doc["document_id"]], policy_version="kyb_gb_1", expected_version=0, now=NOW + timedelta(minutes=5)))  # fmt: skip
            await tx(
                lambda c: cd.check(
                    c,
                    tenant,
                    checker=checker,
                    decision_id=p["decision_id"],
                    finalize=True,
                    note="",
                    now=NOW + timedelta(minutes=5),
                )
            )
            got = await issue()
            vc = ring.verify(got["credential"], typ=ac.CREDENTIAL_TYP)[1]
            assert (
                vc["issuer"]["qualified_vlei"] is False
                and vc["issuer"]["trust_tier"] == "ZOIKO_EVIDENCE_ISSUER"
            )  # QA-43
            assert "Acme" not in got["credential"] and vc["credentialSubject"]["actions"] == [
                "AUTHORIZE_PAYMENT"
            ]  # QA-44: no company or owner data

            def verify(nonce: str, *, token: str = got["credential"], action: str = "AUTHORIZE_PAYMENT", amount: int = 350000,
                       status_token: str | None = None) -> Any:  # fmt: skip
                return tx(lambda c: ac.verify(c, presentation=token, audience="rp-demo", nonce=nonce,
                                              transaction={"action": action, "amount_minor": amount, "currency": "USD"}, status_token=status_token,
                                              status_max_age=timedelta(hours=1), check=lambda t, typ: ring.verify(t, typ=typ)[1], now=NOW + timedelta(minutes=10)))  # fmt: skip

            assert (await verify("nonce-000000000001"))["decision"] == "AUTHORIZED"
            assert (await verify("nonce-000000000001"))["reason"] == "NONCE_REPLAYED"  # QA-46
            assert (await verify("nonce-000000000002", action="SIGN_AGREEMENT"))[
                "reason"
            ] == "ACTION_OUT_OF_SCOPE"
            assert (await verify("nonce-000000000003", amount=500001))[
                "reason"
            ] == "OVER_PER_USE_CEILING"
            forged = forger.sign(vc, typ=ac.CREDENTIAL_TYP)
            assert (await verify("nonce-000000000004", token=forged))[
                "reason"
            ] == "SIGNATURE_INVALID"  # QA-42
            old = ring.sign(
                {
                    "credential_id": got["credential_id"],
                    "status": "ISSUED",
                    "as_of": (NOW - timedelta(hours=3)).isoformat(),
                },
                typ=ac.STATUS_TYP,
            )
            stale = await verify("nonce-000000000005", status_token=old)
            assert (
                stale["decision"] == "UNKNOWN_CURRENT_STATUS" and stale["signature"] == "VALID"
            )  # QA-45

            await tx(
                lambda c: company.revoke_mandate(
                    c,
                    tenant,
                    mid,
                    by=checker,
                    reason="power of attorney ended early",
                    now=NOW + timedelta(minutes=6),
                )
            )
            revoked = await verify("nonce-000000000006")
            assert (
                revoked["reason"] == "CREDENTIAL_REVOKED" and revoked["signature"] == "VALID"
            )  # QA-47

    asyncio.run(run())
