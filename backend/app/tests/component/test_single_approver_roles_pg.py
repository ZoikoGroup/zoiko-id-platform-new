"""One operator signs every role of a market release (CR-195), against the real database.

A release's database rules are the hardest case for one person: the author may record no evidence and approve nothing, nobody who recorded
evidence may approve, and each person signs a release once. With the setting on, each gate and each approval role is recorded under its own
stand-in (`single_operator.for_role`), so the database's rules hold exactly as before while the real operator stays the author and the actor."""

from __future__ import annotations

import dataclasses
from collections.abc import Iterator
from typing import Any

import pytest
from test_market_release_pg import NOW, PACK, _market, _refused, _rid, _run
from zid_platform import single_operator
from zid_platform.modules.operator_access.application import service
from zid_platform.modules.verification.domain import market_release as md
from zid_platform.modules.verification.infrastructure import market_release_store as store

OPERATOR = (
    "00000000-0000-4000-8000-000000000a01"  # the one real operator: author, recorder and approver
)


@pytest.fixture(autouse=True)
def _reset() -> Iterator[None]:
    service.configure_direct_mode(False)
    yield
    service.configure_direct_mode(False)


async def _release_by_one_operator(c: Any, market: md.MarketKey, rid: str) -> md.MarketRelease:
    r = md.new_release(rid, market, author=OPERATOR)
    await store.insert_draft(c, r, now=NOW)
    for g in md.GATES:
        r = md.record_gate(
            r,
            gate=g.gate_id,
            status=md.GateStatus.PASSED,
            evidence_ref=f"EVID-{g.gate_id}",
            role=g.owner_role,
            by=single_operator.for_role(OPERATOR, f"release.gate:{g.owner_role}"),
            at=NOW,
        )
        await store.add_gate_result(c, r, r.results[-1])
    f = md.freeze(r, (PACK,))
    await store.freeze(c, f, now=NOW)
    for role in md.RELEASE_APPROVER_ROLES:
        f = md.approve_release(
            f,
            role=role,
            approver=single_operator.for_role(OPERATOR, f"release.approve:{role}"),
            signed_hash=f.release_hash or "",
        )
        await store.add_approval(c, f, role=role, now=NOW)
    return f


def test_one_operator_takes_a_release_from_draft_to_launched_through_the_databases_own_rules(
    rt_url: str,
) -> None:
    service.configure_direct_mode(False, single_approver=True)
    market, rid = _market(), _rid()

    async def work(c: Any) -> md.MarketRelease | None:
        f = await _release_by_one_operator(c, market, rid)
        await store.set_status(c, rid, f.version, md.ReleaseStatus.RELEASEABLE, now=NOW)
        await store.set_status(c, rid, f.version, md.ReleaseStatus.LAUNCHED, now=NOW)
        return await store.load(c, rid, 1)

    loaded = _run(rt_url, work)
    assert (
        loaded is not None
        and loaded.status is md.ReleaseStatus.LAUNCHED
        and loaded.author == OPERATOR
    )
    approvers = {a.approver for a in loaded.approvals.values()}
    recorders = {r.recorded_by for r in loaded.results}
    assert len(approvers) == len(md.RELEASE_APPROVER_ROLES), "one stand-in per role"
    assert OPERATOR not in approvers | recorders and not approvers & recorders


def test_the_database_still_refuses_the_real_author_approving_their_own_release(
    rt_url: str,
) -> None:
    market, rid = _market(), _rid()

    async def work(c: Any) -> None:
        r = md.new_release(rid, market, author=OPERATOR)
        await store.insert_draft(c, r, now=NOW)
        for g in md.GATES:
            r = md.record_gate(
                r,
                gate=g.gate_id,
                status=md.GateStatus.PASSED,
                evidence_ref=f"EVID-{g.gate_id}",
                role=g.owner_role,
                by=f"rec-{g.owner_role}",
                at=NOW,
            )
            await store.add_gate_result(c, r, r.results[-1])
        f = md.freeze(r, (PACK,))
        await store.freeze(c, f, now=NOW)
        # the Python rule yields with one operator; the constraint in the database does not, so the real id is never written
        service.configure_direct_mode(False, single_approver=True)
        f = md.approve_release(f, role="legal", approver=OPERATOR, signed_hash=f.release_hash or "")
        await store.add_approval(c, f, role="legal", now=NOW)

    _refused(rt_url, work, "author of a release cannot approve it")


def test_a_stand_in_that_recorded_evidence_cannot_also_approve(rt_url: str) -> None:
    """The gate and approval stand-ins are kept apart: the same role name on both sides must not collide."""
    service.configure_direct_mode(False, single_approver=True)
    assert single_operator.for_role(OPERATOR, "release.gate:legal") != single_operator.for_role(
        OPERATOR, "release.approve:legal"
    )
    assert dataclasses.is_dataclass(md.MarketRelease)
