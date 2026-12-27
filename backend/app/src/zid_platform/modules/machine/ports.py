"""Public Protocol interface of the machine module. Other modules import ONLY this.

Workload identity (DEC-F7; F-W6):
- `resolve_workload(conn, spiffe_id=<mesh-verified SpiffeId>, environment_id=..., artifact_digest=...)`
  -> WorkloadPrincipal (the logical principal it may act as) or MachineError with every blocker.
- `issue_workload_lease(conn, tenant, agent_id, audience=, purpose=, scope=)` -> a short-lived, audience- and purpose-bound lease for
  an in-process agent run, from the same issuance decision (CR-091). `lease_problems` re-checks it at every step and
  `revoke_workload_lease` ends it. A lease is never a bearer token, so there is nothing secret to store or log.
"""

from __future__ import annotations

from sqlalchemy.ext.asyncio import AsyncConnection

from zid_platform.modules.machine.application.agents import lifecycle_sweep
from zid_platform.modules.machine.application.daara import schedule_due as daara_schedule_due
from zid_platform.modules.machine.application.daara import work_queue as daara_work_queue
from zid_platform.modules.machine.application.governance import (
    configure as configure_agent_governance,
)
from zid_platform.modules.machine.application.governance import frozen_codes as _frozen_codes
from zid_platform.modules.machine.application.governance import (
    sweep_all_tenants as governance_sweep,
)
from zid_platform.modules.machine.application.identity_status import (
    AgentIdentityStatus,
    agent_identity_status,
)
from zid_platform.modules.machine.application.leases import (
    LEASE_LIFETIME,
    WorkloadLease,
    issue_workload_lease,
    lease_problems,
    revoke_workload_lease,
)
from zid_platform.modules.machine.application.payables_summary import (
    send_due as payables_send_due_summaries,
)
from zid_platform.modules.machine.application.run_metering import (
    agent_runs_between,
    key_agent_run,
    runs_by_company,
)
from zid_platform.modules.machine.application.workload import WorkloadPrincipal, resolve_workload
from zid_platform.modules.machine.domain.agents import MachineError
from zid_platform.modules.machine.domain.api_agents import (
    configure_ceiling as configure_api_agent_tool_ceiling,
)

__all__ = [
    "LEASE_LIFETIME",
    "AgentIdentityStatus",
    "MachineError",
    "WorkloadLease",
    "WorkloadPrincipal",
    "activate_agent",
    "active_agent_count",
    "agent_identity_status",
    "agent_runs_between",
    "agent_status",
    "agents_to_review",
    "configure_agent_governance",
    "configure_api_agent_tool_ceiling",
    "daara_schedule_due",
    "daara_work_queue",
    "emergency_frozen",
    "governance_sweep",
    "issue_workload_lease",
    "key_agent_run",
    "lease_problems",
    "lifecycle_sweep",
    "payables_send_due_summaries",
    "resolve_workload",
    "revoke_workload_lease",
    "runs_by_company",
]


async def emergency_frozen(conn: AsyncConnection, agent_ids: list[str]) -> bool:
    """True when any of these agents, or the whole company, is under an emergency stop (AG-WF-002 section 12). Enforced in every governance mode."""
    return bool(await _frozen_codes(conn, agent_ids))


async def agents_to_review(
    conn: AsyncConnection, *, after: str | None, limit: int
) -> list[tuple[str, str]]:
    """(id, status) of the agents a readiness review looks at, after a cursor. Read only."""
    from zid_platform.modules.machine.infrastructure import agent_store

    return await agent_store.review_agent_ids(conn, after=after, limit=limit)


async def active_agent_count(conn: AsyncConnection) -> int:
    """How many governed agents this company has running (ACTIVE). The month's statement counts them under the directive's per-agent charge. Read only."""
    from zid_platform.modules.machine.infrastructure import agent_store

    return await agent_store.count_active(conn)


async def agent_status(conn: AsyncConnection, agent_id: str) -> str | None:
    """An agent's lifecycle status, or None if this tenant has no such agent (approval cases check it before they are requested)."""
    from zid_platform.modules.machine.infrastructure import machine_store

    agent = await machine_store.load_agent(conn, agent_id)
    return None if agent is None else str(agent.status.value)


async def activate_agent(
    conn: AsyncConnection, tenant_id: str, agent_id: str, *, actor: str
) -> None:
    """Activate an agent. An approved case calls this; the registry classifies the grant of agent authority as A2."""
    from zid_platform.modules.machine.application.agents import activate

    await activate(conn, tenant_id, agent_id, actor=actor)
