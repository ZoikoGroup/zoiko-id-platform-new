"""The read-only identity metadata adapter: the two read tools of the agent (ZID-AG-WF-001 sections 03, 09; CR-091).

`read_mandate_metadata` returns the approved projection of the tenant's live mandates homed in this cell, joined with the approved scope
and evidence reference of the grant each rests on; `read_agent_identity_status` returns whether an executing agent's sponsor is active.
Both go through the ports of the modules that own the data, only return ids, states, dates and scope sets, and never a document, a
credential, a biometric or a personal field. Every call is authorized by the caller before it reaches here (AT-09).
"""

from __future__ import annotations

from collections.abc import Awaitable, Callable
from datetime import datetime
from typing import Any, Protocol

from sqlalchemy.ext.asyncio import AsyncConnection

from zid_platform.modules.access_readiness.domain.policy import READ_AGENT, READ_MANDATE
from zid_platform.modules.access_readiness.domain.rules import (
    EXECUTOR_AGENT,
    EXECUTOR_PERSON,
    LIVE_STATUSES,
    AgentFacts,
    MandateFacts,
)
from zid_platform.modules.authority.ports import grant_review_facts
from zid_platform.modules.machine.ports import agent_identity_status, agents_to_review
from zid_platform.modules.mandate.ports import live_executor_ids, mandate_metadata_page
from zid_platform.modules.tenant.ports import live_roles

# (tool, resource) -> None, or raises ReadinessError after recording the denial
Authorize = Callable[[str, str], Awaitable[None]]

PAGE_SIZE = (
    500  # one read of the data store; a run of up to the scope's limit is read page after page
)


class FactList(list[Any]):
    """The facts of one kind a run read. `more` is true when the data held more than the run's limit, so a run can say it left some unread instead of looking complete."""

    more: bool = False


class MetadataAdapter(Protocol):
    async def read_mandates(
        self,
        conn: AsyncConnection,
        *,
        authorize: Authorize,
        cell_uuid: str | None,
        limit: int,
        now: datetime,
    ) -> list[MandateFacts]: ...

    async def read_agents(
        self,
        conn: AsyncConnection,
        *,
        authorize: Authorize,
        cell_uuid: str | None,
        limit: int,
        now: datetime,
    ) -> list[AgentFacts]: ...


class LiveMetadataAdapter:
    """The real projection over the mandate, authority and machine ports."""

    async def read_mandates(
        self,
        conn: AsyncConnection,
        *,
        authorize: Authorize,
        cell_uuid: str | None,
        limit: int,
        now: datetime,
    ) -> list[MandateFacts]:
        if cell_uuid is None:
            raise RuntimeError(
                "no cell configured"
            )  # fail closed: the run is FAILED, nothing is written
        await authorize(READ_MANDATE, "mandates:page")
        # page after page until the data is used up or the run's limit is passed by one: that one record is how a run knows there was more
        page: list[Any] = []
        cursor: str | None = None
        while len(page) < limit + 1:
            want = min(PAGE_SIZE, limit + 1 - len(page))
            got = await mandate_metadata_page(
                conn, home_cell=cell_uuid, statuses=sorted(LIVE_STATUSES), limit=want, after=cursor
            )
            page.extend(got)
            if len(got) < want:
                break
            cursor = got[-1].mandate_id
        more = len(page) > limit
        page = page[:limit]
        sponsors: dict[str, tuple[bool, str | None, bool | None]] = {}
        executors: dict[str, tuple[str | None, bool | None, frozenset[str] | None]] = {}
        out = FactList()
        out.more = more
        for m in page:
            if m.executor_principal_id not in sponsors:
                await authorize(READ_AGENT, f"agent:{m.executor_principal_id}")
                sponsors[m.executor_principal_id] = await _sponsor(
                    conn, m.executor_principal_id, now
                )
            required, sponsor_ref, sponsor_active = sponsors[m.executor_principal_id]
            if m.executor_principal_id not in executors:
                executors[m.executor_principal_id] = await _executor(
                    conn, m.executor_principal_id, now
                )
            kind, executor_active, executor_actions = executors[m.executor_principal_id]
            grant = await grant_review_facts(conn, m.authority_grant_id)
            out.append(
                MandateFacts(
                    mandate_id=m.mandate_id,
                    status=m.status,
                    valid_to=m.valid_to,
                    assigned_actions=m.allowed_actions,
                    assigned_tools=m.tools,
                    grant_found=grant is not None,
                    approved_actions=grant.actions if grant else None,
                    approved_tools=grant.tools if grant else None,
                    evidence_ref=grant.evidence_ref if grant else None,
                    grant_ref=grant.grant_id if grant else None,
                    sponsor_required=required,
                    sponsor_ref=sponsor_ref,
                    sponsor_active=sponsor_active,
                    executor_ref=m.executor_principal_id,
                    executor_kind=kind,
                    executor_active=executor_active,
                    executor_allowed_actions=executor_actions,
                )
            )
        return out

    async def read_agents(
        self,
        conn: AsyncConnection,
        *,
        authorize: Authorize,
        cell_uuid: str | None,
        limit: int,
        now: datetime,
    ) -> list[AgentFacts]:
        """The agents a review looks at (those that can act, or are stopped but not retired), each with what makes it trustworthy. Read page after page like the mandates."""
        if cell_uuid is None:
            raise RuntimeError(
                "no cell configured"
            )  # fail closed: the run is FAILED, nothing is written
        await authorize(READ_AGENT, "agents:page")
        holders = await live_executor_ids(conn, home_cell=cell_uuid, statuses=sorted(LIVE_STATUSES))
        listed: list[tuple[str, str]] = []
        cursor: str | None = None
        while len(listed) < limit + 1:
            want = min(PAGE_SIZE, limit + 1 - len(listed))
            got = await agents_to_review(conn, after=cursor, limit=want)
            listed.extend(got)
            if len(got) < want:
                break
            cursor = got[-1][0]
        more = len(listed) > limit
        out = FactList()
        out.more = more
        for agent_id, status in listed[:limit]:
            await authorize(READ_AGENT, f"agent:{agent_id}")
            try:
                st = await agent_identity_status(conn, agent_id, now=now)
            except Exception:  # noqa: BLE001 - an unreadable registry is an unknown, never a healthy agent
                st = None
            out.append(
                AgentFacts(
                    agent_ref=agent_id,
                    status=status,
                    sponsor_active=None if st is None else st.sponsor_active,
                    expires_at=None if st is None else st.expires_at,
                    blueprint_approved=None if st is None else st.blueprint_approved,
                    live_bindings=None if st is None else st.live_bindings,
                    attested=None if st is None else st.attested,
                    holds_live_mandates=agent_id in holders,
                )
            )
        return out


async def _executor(
    conn: AsyncConnection, executor_id: str, now: datetime
) -> tuple[str | None, bool | None, frozenset[str] | None]:
    """(kind, whether it is live, what an agent could ever do). An agent is live only while ACTIVE and unexpired; a person only while holding an active role
    in the company. Anything unreadable is None: the rules treat that as not live, never as healthy."""
    try:
        agent = await agent_identity_status(conn, executor_id, now=now)
    except Exception:  # noqa: BLE001 - an unreadable registry is an unknown, never a healthy executor
        return EXECUTOR_AGENT, None, None
    if agent is not None:
        live = agent.status == "ACTIVE" and (agent.expires_at is None or agent.expires_at > now)
        return EXECUTOR_AGENT, live, agent.allowed_actions
    try:
        roles = await live_roles(conn, executor_id)
    except Exception:  # noqa: BLE001
        return EXECUTOR_PERSON, None, None
    return EXECUTOR_PERSON, any(r.status.value == "ACTIVE" for r in roles), None


async def _sponsor(
    conn: AsyncConnection, executor_id: str, now: datetime
) -> tuple[bool, str | None, bool | None]:
    """(a sponsor is required, its reference, whether it is active). Only an AI agent has a registered sponsor; None means unreadable."""
    try:
        agent = await agent_identity_status(conn, executor_id, now=now)
    except Exception:  # noqa: BLE001 - an unreadable registry is an unknown, never a healthy sponsor
        return True, None, None
    if agent is None:
        return False, None, None
    return True, agent.sponsor_principal_id, agent.sponsor_active
