"""The small-team waiver of the security review and activation (ZID_AGENT_SMALL_TEAM_REVIEW), against PostgreSQL.

A company with one Owner and one Admin, both in an agent's chain of accountability, can never meet the independence rule. With the waiver on, the one Owner or Admin may record the security
review and activate the agent, but only while no Owner or Admin exists outside the chain, and each use is written into the review and the audit trail.
"""

from __future__ import annotations

from typing import Any

import pytest
from access_readiness_fixture import World
from admin_fixture import give_tenant_role
from sqlalchemy import text
from zid_platform.modules.machine.application import agents as service
from zid_platform.modules.machine.application.agents import WAIVER_NOTE
from zid_platform.modules.machine.ports import MachineError

REVIEW = "SECURITY_REVIEW"


def refused(code: str) -> Any:
    return pytest.raises(MachineError, match=code)


def test_the_waiver_holds_only_for_the_one_owner_or_admin_and_only_until_a_second_one_exists(
    rt_url: str, owner_url: str
) -> None:
    w = World(rt_url, owner_url).start()

    async def scenario(c: Any) -> dict[str, Any]:
        t, agent = w.tenant, w.daara

        # the sponsor answers for the agent but holds no Owner or Admin role: the waiver is not for them
        with refused("AGENT_REVIEW_NOT_INDEPENDENT"):
            await service.attest_gate(
                c, t, agent, REVIEW, note="ok", actor=w.sponsor, small_team=True
            )

        await give_tenant_role(
            c, t, w.sponsor, "ADMIN"
        )  # now the company's one Admin, and in the chain

        # switched off, the rule is exactly as before
        with refused("AGENT_REVIEW_NOT_INDEPENDENT"):
            await service.attest_gate(
                c, t, agent, REVIEW, note="ok", actor=w.sponsor, small_team=False
            )
        with refused("AGENT_REVIEW_NOT_INDEPENDENT"):
            await service.activate(c, t, agent, actor=w.sponsor, small_team=False)

        # the screen can ask whether the waiver applies to the person looking: yes for the one in the chain who may use it, no when switched off
        on = await service.readiness(c, agent, actor=w.sponsor, small_team=True)
        off = await service.readiness(c, agent, actor=w.sponsor, small_team=False)
        assert (
            on["independence_waiver_available"] is True
            and off["independence_waiver_available"] is False
        )
        assert (await service.readiness(c, agent))[
            "independence_waiver_available"
        ] is False  # no actor, nothing offered

        # switched on, and no one independent exists: allowed, and the review itself says the rule was waived
        done = await service.attest_gate(
            c, t, agent, REVIEW, note="reviewed", actor=w.sponsor, small_team=True
        )
        assert done["note"].startswith("reviewed") and WAIVER_NOTE in done["note"]
        audit = (
            await c.execute(
                text(
                    "SELECT count(*) FROM evidence.audit_record WHERE event_type = 'agent_registry.independence_waived'"
                )
            )
        ).scalar_one()
        assert audit == 1
        # activation gets past the independence rule (it may still stop on the other gates, which is a different answer)
        with pytest.raises(MachineError) as stopped:
            await service.activate(c, t, agent, actor=w.sponsor, small_team=True)
        assert stopped.value.code != "AGENT_REVIEW_NOT_INDEPENDENT"

        # a second Admin outside the chain exists: nobody in the chain may stand in for them any more
        await give_tenant_role(c, t, w.reviewer, "ADMIN")
        assert (await service.readiness(c, agent, actor=w.sponsor, small_team=True))[
            "independence_waiver_available"
        ] is False
        assert (await service.readiness(c, agent, actor=w.reviewer, small_team=True))[
            "independence_waiver_available"
        ] is False  # and the outsider needs no waiver
        with refused("AGENT_REVIEW_NOT_INDEPENDENT"):
            await service.attest_gate(
                c, t, agent, REVIEW, note="again", actor=w.sponsor, small_team=True
            )
        with refused("AGENT_REVIEW_NOT_INDEPENDENT"):
            await service.activate(c, t, agent, actor=w.sponsor, small_team=True)

        # the independent Admin reviews as normal, with no waiver note
        return await service.attest_gate(
            c, t, agent, REVIEW, note="independent", actor=w.reviewer, small_team=True
        )

    outsider = w.db(scenario)
    assert WAIVER_NOTE not in outsider["note"] and outsider["attested_by"] == w.reviewer
