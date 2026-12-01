"""ZID-AG-WF-002 section 04 (four-eyes): the people who answer for an agent cannot be the ones who switch it on (CR-142)."""

from __future__ import annotations

import pytest
from zid_platform.modules.machine.domain.agents import (
    AgentProfile,
    AgentStatus,
    activator_blockers,
    attestor_blockers,
    independent_reviewer_exists,
)


def agent(**over: object) -> AgentProfile:
    base: dict[str, object] = {
        "agent_principal_id": "a1",
        "tenant_id": "t1",
        "agent_name": "bot",
        "blueprint_id": "bp",
        "blueprint_version": "1",
        "publisher_principal_id": "pub",
        "operator_principal_id": "op",
        "sponsor_principal_id": "sp",
        "owning_organization_id": "org",
        "model_provider": "",
        "allowed_tools": frozenset({"t"}),
        "max_subagent_depth": 0,
        "status": AgentStatus.PENDING_APPROVAL,
    }
    return AgentProfile(**{**base, **over})  # type: ignore[arg-type]


@pytest.mark.parametrize("who", ["sp", "op", "pub"])
def test_the_sponsor_the_operator_and_the_publisher_cannot_activate_their_own_agent(
    who: str,
) -> None:
    assert activator_blockers(who, agent()) == ["AGENT_REVIEW_NOT_INDEPENDENT"]


def test_the_person_who_registered_the_agent_cannot_activate_or_review_it_even_if_they_named_others() -> (
    None
):
    """The registrant may have named three other people as sponsor, operator and publisher and still built the agent themselves."""
    a = agent(registered_by="builder")
    assert activator_blockers("builder", a) == ["AGENT_REVIEW_NOT_INDEPENDENT"]
    assert attestor_blockers("SECURITY_REVIEW", "builder", a) == ["AGENT_REVIEW_NOT_INDEPENDENT"]


def test_an_unknown_registrant_bars_nobody() -> None:
    """An agent from before the column has no registrant on its record. None must never match a real actor."""
    a = agent(registered_by=None)
    assert activator_blockers("someone-else", a) == []
    assert attestor_blockers("SECURITY_REVIEW", "someone-else", a) == []


def test_a_person_outside_the_chain_of_accountability_may_activate() -> None:
    assert activator_blockers("someone-else", agent()) == []


def test_it_is_the_same_set_of_people_the_security_review_already_bars() -> None:
    """One rule for the chain: whoever cannot attest the review cannot activate either, so neither step can be done alone."""
    a = agent(registered_by="builder")
    for who in ("sp", "op", "pub", "builder", "someone-else"):
        barred_review = bool(attestor_blockers("SECURITY_REVIEW", who, a))
        barred_activation = bool(activator_blockers(who, a))
        assert barred_review == barred_activation


def test_an_agent_with_no_sponsor_does_not_let_an_anonymous_actor_through() -> None:
    """A missing sponsor is never 'equal' to a real actor, and activation still needs a sponsor elsewhere (AGENT_SPONSOR_REQUIRED)."""
    assert activator_blockers("someone-else", agent(sponsor_principal_id=None)) == []


@pytest.mark.parametrize("roles", [["OWNER"], ["ADMIN"], ["ADMIN", "VIEWER"], ["OWNER", "ADMIN"]])
def test_an_owner_or_an_admin_may_record_the_security_review(roles: list[str]) -> None:
    from zid_platform.modules.machine.domain.agents import reviewer_role_blockers

    assert reviewer_role_blockers(roles) == []


@pytest.mark.parametrize(
    "roles",
    [[], ["APPROVER"], ["OPERATOR"], ["VIEWER"], ["APPROVER", "OPERATOR", "VIEWER"], ["owner"]],
)
def test_anyone_else_may_not_record_the_security_review(roles: list[str]) -> None:
    """A person with no active Owner or Admin role, or nothing known about them, is refused. The names are exact: no case folding."""
    from zid_platform.modules.machine.domain.agents import reviewer_role_blockers

    assert reviewer_role_blockers(roles) == ["AGENT_REVIEW_ROLE_REQUIRED"]


def test_the_role_rule_sits_on_top_of_independence_not_instead_of_it() -> None:
    """An Owner who is the sponsor is still barred by the independence rule: the role check never runs for them."""
    from zid_platform.modules.machine.domain.agents import reviewer_role_blockers

    assert attestor_blockers("SECURITY_REVIEW", "sp", agent()) == ["AGENT_REVIEW_NOT_INDEPENDENT"]
    assert reviewer_role_blockers(["OWNER"]) == []


# ---- the small-team waiver (ZID_AGENT_SMALL_TEAM_REVIEW): only pure rules here; the live check is in test_agent_small_team_review_pg.py


def test_the_waiver_lifts_the_chain_rule_for_the_review_and_activation_and_nothing_else() -> None:
    a = agent(registered_by="builder")
    for who in ("sp", "op", "pub", "builder"):
        assert attestor_blockers("SECURITY_REVIEW", who, a, independence_waived=True) == []
        assert activator_blockers(who, a, independence_waived=True) == []
    # the other gates were never subject to it, and a revoked agent is still refused whatever the waiver says
    assert attestor_blockers("KILL_PATH_TESTED", "sp", a) == []
    gone = agent(status=AgentStatus.REVOKED)
    assert attestor_blockers("SECURITY_REVIEW", "anyone", gone, independence_waived=True) == [
        "AGENT_INVALID_TRANSITION"
    ]
    assert attestor_blockers("NOT_A_GATE", "sp", a, independence_waived=True) == [
        "AGENT_GATE_UNKNOWN"
    ]


def test_without_the_waiver_nothing_changed() -> None:
    a = agent()
    assert attestor_blockers("SECURITY_REVIEW", "sp", a) == ["AGENT_REVIEW_NOT_INDEPENDENT"]
    assert activator_blockers("sp", a) == ["AGENT_REVIEW_NOT_INDEPENDENT"]
    assert attestor_blockers("SECURITY_REVIEW", "sp", a, independence_waived=False) == [
        "AGENT_REVIEW_NOT_INDEPENDENT"
    ]


def test_an_independent_reviewer_exists_only_when_an_owner_or_admin_is_outside_the_chain() -> None:
    a = agent(registered_by="builder")
    assert (
        independent_reviewer_exists({"sp", "op", "pub", "builder"}, a) is False
    )  # everyone is in the chain
    assert independent_reviewer_exists({"sp", "outsider"}, a) is True
    assert independent_reviewer_exists(set(), a) is False
    # an agent with an unknown registrant must not make "None" look like an outside reviewer
    assert independent_reviewer_exists({"sp"}, agent(registered_by=None)) is False
