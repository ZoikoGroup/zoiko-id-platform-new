"""One operator runs governed mode (ZID_OPERATOR_SINGLE_APPROVER, CR-195).

Governed mode keeps its request, approve, activate and review steps. With the setting on, one operator may take every side of
them. These tests pin what yields (the "a different person" rules) and what does not (roles, concentration of powers, the
customer's lockbox, and the whole of governed mode when the setting is off)."""

from __future__ import annotations

from collections.abc import Iterator

import pytest
from zid_platform import single_operator
from zid_platform.modules.operator_access.application import service
from zid_platform.modules.operator_access.domain import model as m
from zid_platform.settings import Settings

ALL = frozenset(
    {m.OperatorRole.REQUESTER.value, m.OperatorRole.APPROVER.value, m.OperatorRole.REVIEWER.value}
)


@pytest.fixture(autouse=True)
def _reset() -> Iterator[None]:
    service.configure_direct_mode(False)
    yield
    service.configure_direct_mode(False)


def _approve(*, single: bool, **kw: object) -> None:
    args: dict[str, object] = {
        "approver": "op-1",
        "requester": "op-1",
        "approver_roles": ALL,
        "already_approved": set(),
        "approver_active_capabilities": set(),
        "requested_capability": "key.admin",
    }
    args.update(kw)
    m.check_approver(single_operator=single, **args)  # type: ignore[arg-type]


# ----------------------------------------------------------------------------------------------- approvers


def test_governed_mode_refuses_self_approval_and_a_repeat_decision() -> None:
    with pytest.raises(m.OperatorAccessError) as e:
        _approve(single=False)
    assert e.value.code == "APPROVER_SELF_APPROVAL"
    with pytest.raises(m.OperatorAccessError) as e:
        _approve(single=False, approver="op-2", already_approved={"op-2"})
    assert e.value.code == "APPROVER_ALREADY_DECIDED"
    with pytest.raises(m.OperatorAccessError) as e:
        _approve(single=False, approver="op-2", approver_active_capabilities={"key.admin"})
    assert e.value.code == "APPROVER_SOD_CONFLICT"


def test_one_operator_may_approve_their_own_request_and_decide_again() -> None:
    _approve(single=True)
    _approve(single=True, already_approved={"op-1"})
    _approve(
        single=True, approver_active_capabilities={"key.admin"}
    )  # the same capability is not a second-person rule


def test_the_approver_role_is_an_authorization_boundary_and_is_always_required() -> None:
    for single in (False, True):
        with pytest.raises(m.OperatorAccessError) as e:
            _approve(
                single=single,
                approver="op-2",
                approver_roles=frozenset({m.OperatorRole.REQUESTER.value}),
            )
        assert e.value.code == "APPROVER_ROLE_MISSING"


def test_a_concentration_of_powers_still_blocks_an_approval_with_one_operator() -> None:
    with pytest.raises(m.OperatorAccessError) as e:
        _approve(
            single=True,
            requested_capability="security.policy",
            approver_active_capabilities={"key.admin"},
        )
    assert e.value.code == "APPROVER_SOD_CONFLICT"


# ----------------------------------------------------------------------------------------------- reviewers


def test_break_glass_review_by_the_same_operator_only_with_the_setting() -> None:
    with pytest.raises(m.OperatorAccessError) as e:
        m.check_reviewer(reviewer="op-1", requester="op-1", reviewer_roles=ALL)
    assert e.value.code == "REVIEWER_SELF_REVIEW"
    m.check_reviewer(reviewer="op-1", requester="op-1", reviewer_roles=ALL, single_operator=True)


def test_the_reviewer_role_is_always_required() -> None:
    for single in (False, True):
        with pytest.raises(m.OperatorAccessError) as e:
            m.check_reviewer(
                reviewer="op-2",
                requester="op-1",
                reviewer_roles=frozenset({m.OperatorRole.REQUESTER.value}),
                single_operator=single,
            )
        assert e.value.code == "REVIEWER_ROLE_MISSING"


# ----------------------------------------------------------------------------------------------- separation of duties


def test_every_rule_blocks_in_governed_mode_and_only_the_concentration_rules_remain_for_one_operator() -> (
    None
):
    names = {r.name for r in m.CONFLICT_SETS}
    assert m.CONCENTRATION_RULES <= names, "a concentration rule was renamed or removed"
    for rule in m.CONFLICT_SETS:
        a, b = sorted(rule.capabilities)[:2]
        assert rule.name in m.conflicts(a, {b}), rule.name
        remains = rule.name in m.conflicts(a, {b}, single_operator=True)
        assert remains is (rule.name in m.CONCENTRATION_RULES), rule.name


def test_a_maker_and_a_checker_capability_may_be_held_together_by_one_operator() -> None:
    with pytest.raises(m.OperatorAccessError):
        m.check_sod("regulatory.pack.approve_legal", {"regulatory.pack.approve_grc"})
    m.check_sod(
        "regulatory.pack.approve_legal", {"regulatory.pack.approve_grc"}, single_operator=True
    )


def test_production_admin_evidence_admin_key_admin_and_security_policy_are_never_concentrated() -> (
    None
):
    held = {"key.admin"}
    for cap in ("security.policy", "evidence.admin", "prod.db.breakglass"):
        with pytest.raises(m.OperatorAccessError) as e:
            m.check_sod(cap, held, single_operator=True)
        assert e.value.code == "OPERATOR_SOD_CONFLICT"


# ----------------------------------------------------------------------------------------------- the switch


def test_the_setting_defaults_to_off() -> None:
    assert Settings().operator_single_approver is False


def test_governed_mode_with_the_setting_is_not_direct_mode() -> None:
    service.configure_direct_mode(False, single_approver=True)
    assert single_operator.enabled() and service.single_approver()
    assert not service.direct_mode(), (
        "no access request is skipped: only the second-person rules yield"
    )
    service.configure_direct_mode(True)
    assert service.direct_mode() and service.single_approver()
    service.configure_direct_mode(False)
    assert not service.direct_mode() and not service.single_approver()


def test_a_deployed_cell_refuses_the_setting_without_the_explicit_acknowledgement() -> None:
    with pytest.raises(RuntimeError):
        service.require_direct_mode_ack("governed", "production", None, single_approver=True)
    with pytest.raises(RuntimeError):
        service.require_direct_mode_ack("governed", "production", "yes", single_approver=True)
    service.require_direct_mode_ack(
        "governed", "production", service.DIRECT_MODE_ACK, single_approver=True
    )
    for env in ("local", "test", "dev"):
        service.require_direct_mode_ack("governed", env, None, single_approver=True)
    service.require_direct_mode_ack(
        "governed", "production", None
    )  # governed without the setting needs nothing


# ----------------------------------------------------------------------------------------------- stand-ins


def test_the_second_person_is_the_real_one_unless_the_requester_acts_on_their_own_request() -> None:
    service.configure_direct_mode(False, single_approver=True)
    assert service._second_person("op-2", "op-1") == "op-2"
    assert service._second_person("op-1", "op-1") == single_operator.DIRECT_APPROVER


def test_each_signing_role_gets_its_own_stand_in_that_never_equals_a_real_person() -> None:
    assert single_operator.for_role("op-1", "legal") == "op-1"  # setting off: the real person
    service.configure_direct_mode(False, single_approver=True)
    roles = ("legal", "security_grc", "qa", "product_owner")
    standins = [single_operator.for_role("op-1", r) for r in roles]
    assert len(set(standins)) == len(roles), "tables keyed on the signer need one per role"
    assert single_operator.DIRECT_APPROVER not in standins and "op-1" not in standins
    assert standins == [single_operator.for_role("op-2", r) for r in roles], (
        "stable: the same role is the same stand-in"
    )
