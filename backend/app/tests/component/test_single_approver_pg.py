"""Governed mode with one operator (ZID_OPERATOR_SINGLE_APPROVER, CR-195), against a real database.

One registered operator holds the REQUESTER, APPROVER and REVIEWER roles. With the setting on, that operator requests, approves, activates and
reviews their own operator-plane actions: every step is still taken and recorded, the database's own different-person constraints still hold
(the second person is recorded as the fixed DIRECT_APPROVER, the real operator stays the requester and the actor), and the customer's lockbox
is never skipped. With the setting off nothing changes."""

from __future__ import annotations

import asyncio
import uuid
from collections.abc import Iterator
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from conftest import ctx, engine
from sqlalchemy import text
from zid_db import tenant_transaction
from zid_platform import single_operator
from zid_platform.modules.operator_access.application import service
from zid_platform.modules.operator_access.domain.model import (
    CAPABILITIES,
    GrantState,
    OperatorAccessError,
    OperatorRole,
    ReviewOutcome,
    Scope,
)
from zid_platform.modules.principal.domain.principal import (
    Principal,
    PrincipalStatus,
    PrincipalType,
)
from zid_platform.modules.principal.infrastructure.principal_store import create_principal

CELL, ENV = "uk-1", "test"


def uid() -> str:
    return str(uuid.uuid4())


@pytest.fixture(autouse=True)
def _reset() -> Iterator[None]:
    service.configure_direct_mode(False)
    yield
    service.configure_direct_mode(False)


class World:
    def __init__(self, rt_url: str, owner_url: str) -> None:
        self.rt_url, self.owner_url = rt_url, owner_url
        self.op_tenant, self.customer, self.solo = uid(), uid(), uid()
        self.settings = service.OperatorSettings(
            tenant_id=self.op_tenant, environment=ENV, cell_id=CELL
        )
        self.op = service.Operator(self.op_tenant, self.solo, datetime.now(UTC))
        asyncio.run(self._seed())

    async def _seed(self) -> None:
        async with engine(self.rt_url) as eng:
            async with tenant_transaction(eng, ctx(self.op_tenant)) as c:
                await create_principal(
                    c,
                    Principal(
                        self.solo, self.op_tenant, PrincipalType.HUMAN, PrincipalStatus.ACTIVE, CELL
                    ),
                )
                await service.register_operator(
                    c,
                    tenant_id=self.op_tenant,
                    principal_id=self.solo,
                    jurisdiction="GB",
                    roles=frozenset(
                        {OperatorRole.REQUESTER, OperatorRole.APPROVER, OperatorRole.REVIEWER}
                    ),
                    now=datetime.now(UTC),
                )
            async with tenant_transaction(eng, ctx(self.customer)) as c:
                await create_principal(
                    c,
                    Principal(
                        uid(), self.customer, PrincipalType.HUMAN, PrincipalStatus.ACTIVE, CELL
                    ),
                )

    def access(self, capability: str) -> service.AccessInput:
        cap = CAPABILITIES[capability]
        return service.AccessInput(
            capability=capability,
            case_ref="INC-1",
            reason="a single operator runs governed mode",
            target_tenant_id=self.customer if cap.scope is Scope.TENANT else None,
            environment=ENV,
            cell_id=CELL,
            resource_scope="*",
            duration=timedelta(minutes=30),
        )

    def run(self, fn: Any) -> Any:
        async def go() -> Any:
            async with (
                engine(self.rt_url) as eng,
                tenant_transaction(eng, ctx(self.op_tenant)) as c,
            ):
                return await fn(c)

        return asyncio.run(go())

    def rows(self, sql: str, **params: Any) -> list[Any]:
        async def go() -> list[Any]:
            async with engine(self.owner_url) as eng, eng.begin() as c:
                return list((await c.execute(text(sql), params)).all())

        return asyncio.run(go())


@pytest.fixture
def world(rt_url: str, owner_url: str) -> World:
    return World(rt_url, owner_url)


def _refused(w: World, fn: Any) -> str:
    with pytest.raises(OperatorAccessError) as e:
        w.run(fn)
    return e.value.code


# --------------------------------------------------------------------------------------------------------- one operator, every step


def test_one_operator_requests_approves_activates_and_the_record_names_them(world: World) -> None:
    service.configure_direct_mode(False, single_approver=True)
    now = datetime.now(UTC)
    cap = "key.admin"
    assert CAPABILITIES[cap].two_person, "the point: a capability that normally needs two approvers"
    g = world.run(
        lambda c: service.request_access(c, world.settings, world.op, world.access(cap), now)
    )
    assert g.state is GrantState.REQUESTED and g.required_approvals == 1
    g = world.run(lambda c: service.approve(c, world.settings, world.op, g.jit_grant_id, now))
    assert g.state is GrantState.APPROVED, "approval is a real step: the grant waits for it"
    g = world.run(lambda c: service.activate(c, world.settings, world.op, g.jit_grant_id, now))
    assert g.state is GrantState.ACTIVE and g.requester_principal_id == world.solo

    row = world.rows(
        "SELECT requester_principal_id, approver_principal_id, verdict FROM platform.operator_access_approval WHERE jit_grant_id = :g",
        g=uuid.UUID(g.jit_grant_id),
    )
    assert len(row) == 1 and str(row[0].requester_principal_id) == world.solo
    assert (
        str(row[0].approver_principal_id) == single_operator.DIRECT_APPROVER
        and row[0].verdict == "APPROVE"
    )
    kinds = {
        r.event_type
        for r in world.rows("SELECT event_type FROM evidence.audit_record WHERE tenant_id IS NULL")
    }
    assert {
        "operator_access.requested",
        "operator_access.approved",
        "operator_access.activated",
    } <= kinds


def test_without_the_setting_governed_mode_still_needs_two_people(world: World) -> None:
    now = datetime.now(UTC)
    g = world.run(
        lambda c: service.request_access(
            c, world.settings, world.op, world.access("key.admin"), now
        )
    )
    assert g.required_approvals == 2
    assert (
        _refused(world, lambda c: service.approve(c, world.settings, world.op, g.jit_grant_id, now))
        == "APPROVER_SELF_APPROVAL"
    )


def test_a_request_already_waiting_for_two_approvals_needs_one_when_the_setting_is_turned_on(
    world: World,
) -> None:
    now = datetime.now(UTC)
    g = world.run(
        lambda c: service.request_access(
            c, world.settings, world.op, world.access("key.admin"), now
        )
    )
    assert g.required_approvals == 2
    service.configure_direct_mode(False, single_approver=True)
    g = world.run(lambda c: service.approve(c, world.settings, world.op, g.jit_grant_id, now))
    assert g.state is GrantState.APPROVED


# --------------------------------------------------------------------------------------------------------- separation of duties


def test_a_maker_and_a_checker_capability_may_be_requested_together_but_not_powers_that_must_never_concentrate(
    world: World,
) -> None:
    now = datetime.now(UTC)
    maker, checker = "regulatory.pack.approve_legal", "regulatory.pack.approve_grc"
    world.run(
        lambda c: service.request_access(c, world.settings, world.op, world.access(maker), now)
    )
    assert (
        _refused(
            world,
            lambda c: service.request_access(
                c, world.settings, world.op, world.access(checker), now
            ),
        )
        == "OPERATOR_SOD_CONFLICT"
    )
    service.configure_direct_mode(False, single_approver=True)
    world.run(
        lambda c: service.request_access(c, world.settings, world.op, world.access(checker), now)
    )

    world.run(
        lambda c: service.request_access(
            c, world.settings, world.op, world.access("key.admin"), now
        )
    )
    assert (
        _refused(
            world,
            lambda c: service.request_access(
                c, world.settings, world.op, world.access("security.policy"), now
            ),
        )
        == "OPERATOR_SOD_CONFLICT"
    ), "key admin and security policy are never concentrated, with one operator or many"


# --------------------------------------------------------------------------------------------------------- break-glass


def test_break_glass_is_reviewed_by_the_same_operator_with_the_setting_and_by_someone_else_without_it(
    world: World,
) -> None:
    now = datetime.now(UTC)
    g, review_id = world.run(
        lambda c: service.break_glass(
            c, world.settings, world.op, world.access("security.policy"), now
        )
    )
    assert g.state is GrantState.ACTIVE and g.break_glass and g.evidence_class == 3
    review = lambda c: service.complete_review(
        c, world.op, review_id, ReviewOutcome.JUSTIFIED, "attack confirmed", now
    )
    assert _refused(world, review) == "REVIEWER_SELF_REVIEW"

    service.configure_direct_mode(False, single_approver=True)
    done = world.run(review)
    assert done.outcome is ReviewOutcome.JUSTIFIED
    row = world.rows(
        "SELECT requester_principal_id, reviewer_principal_id, outcome FROM platform.break_glass_review WHERE review_id = :r",
        r=uuid.UUID(review_id),
    )
    assert str(row[0].requester_principal_id) == world.solo
    assert (
        str(row[0].reviewer_principal_id) == single_operator.DIRECT_APPROVER
        and row[0].outcome == "JUSTIFIED"
    )
    kinds = {
        r.event_type
        for r in world.rows("SELECT event_type FROM evidence.audit_record WHERE tenant_id IS NULL")
    }
    assert "operator_access.review.completed" in kinds


def test_break_glass_never_skips_the_customers_lockbox(world: World) -> None:
    now = datetime.now(UTC)
    customer_data = [n for n, c in CAPABILITIES.items() if c.break_glass and c.customer_data]
    assert customer_data, "the catalogue has break-glass capabilities that read customer data"
    for single in (False, True):
        service.configure_direct_mode(False, single_approver=single)
        for name in customer_data:
            code = _refused(
                world,
                lambda c, n=name: service.break_glass(
                    c, world.settings, world.op, world.access(n), now
                ),
            )
            assert code == "BREAK_GLASS_LOCKBOX_REQUIRED", (name, single)
    # nothing was granted: no grant row, no review row for those capabilities
    assert (
        world.rows(
            "SELECT 1 FROM platform.jit_grant WHERE break_glass AND capability = ANY(:c)",
            c=customer_data,
        )
        == []
    )
    # a capability that does not read customer data still works as an emergency path
    g, _ = world.run(
        lambda c: service.break_glass(
            c, world.settings, world.op, world.access("support.read_metadata"), now
        )
    )
    assert g.state is GrantState.ACTIVE


def test_the_lockbox_is_still_required_for_ordinary_customer_data_access_with_the_setting(
    world: World,
) -> None:
    service.configure_direct_mode(False, single_approver=True)
    now = datetime.now(UTC)
    g = world.run(
        lambda c: service.request_access(
            c, world.settings, world.op, world.access("tenant.data.read"), now
        )
    )
    assert g.lockbox_required and g.lockbox_request_id, "the customer is asked"
    g = world.run(lambda c: service.approve(c, world.settings, world.op, g.jit_grant_id, now))
    assert (
        _refused(
            world, lambda c: service.activate(c, world.settings, world.op, g.jit_grant_id, now)
        )
        == "LOCKBOX_APPROVAL_REQUIRED"
    )
