"""Run one of the platform's own tools AS an agent, when a person asks (the operations agent).

The access readiness agent runs from the console under its own fixed rules. This is the same idea for the three tools that go through the tool gateway
(evidence.lookup, invoices.approve, purchases.create): a person starts the agent on one task, and everything that follows is the agent's, under its own identity.

Who decides what:
* The PERSON's authority for the tool's action is decided by the caller of this module (the same protected-action check every console change uses). Its decision id is
  the decision the grant carries.
* The AGENT's standing is decided by the gateway's own checks: active, sponsor present, chain unbroken, the tool on its list, not frozen, governance quotas.
* A tool that needs a mandate needs one the agent executes, covering the action, the resource and the tool. Capacity is held first and committed only when the tool
  reports EXECUTED; if the gateway refuses, the hold is given back.

Then the same one-use grant, chain re-check, tool run and signed receipt as a call the agent makes itself. Nothing here weakens a check: it only lets a person start the
agent instead of the agent starting itself, and the run names both.
"""

from __future__ import annotations

import uuid
from collections.abc import Awaitable, Callable, Mapping
from datetime import UTC, datetime
from typing import Any

from sqlalchemy.ext.asyncio import AsyncConnection

from zid_platform.modules.machine.application import builtin_tools
from zid_platform.modules.machine.application import tool_gateway as gateway
from zid_platform.modules.machine.application.tool_actions import Settle, Sign
from zid_platform.modules.machine.domain import builtin_tools as bt
from zid_platform.modules.machine.domain.agents import MachineError
from zid_platform.modules.machine.domain.tool_gateway import args_digest
from zid_platform.modules.machine.infrastructure import machine_store, register_store
from zid_platform.modules.mandate.ports import check_for_decision, reserve_for_executor

Decide = Callable[[Any], Awaitable[dict[str, Any]]]


async def run_tool(
    conn: AsyncConnection, tenant_id: str, *, agent_id: str, started_by: str, person_decision_id: str, tool_id: str, arguments: Mapping[str, Any], mandate_id: str | None,
    represented_principal_id: str | None, purpose: str | None, sign: Sign, receipt_sign: Sign, verify: gateway.Verify, issuer: str, action_catalogued: Callable[[str], bool],
    settle: Settle, cell_id: uuid.UUID, writer_epoch: int, now: datetime | None = None,
) -> dict[str, Any]:  # fmt: skip
    now = now or datetime.now(UTC)
    if tool_id not in bt.BUILTIN_TOOLS:
        raise MachineError("TOOL_NOT_BUILTIN", f"{tool_id} is not a tool the platform runs")
    try:
        args = bt.check(tool_id, arguments)
    except bt.ToolArgumentError as e:
        raise MachineError("TOOL_CALL_INVALID", f"{e.code}: {e.detail}") from e
    tool = (await machine_store.load_tools(conn)).get(tool_id)
    if tool is None:
        raise MachineError("TOOL_NOT_FOUND", "this tool is not registered")
    digest = args_digest(arguments)
    value = (str(args["amount"]), args["currency"]) if tool_id == bt.PURCHASES_CREATE else None
    reservation_id: str | None = None
    if tool.requires_mandate:
        if not mandate_id or not represented_principal_id:
            raise MachineError(
                "TOOL_RUN_MANDATE_REQUIRED",
                "this tool needs a mandate the agent executes, and the person it acts for",
            )
        if value is not None:
            try:
                reservation_id = await reserve_for_executor(
                    conn, tenant_id, mandate_id, executor_id=agent_id, action=tool.canonical_action, tool=tool_id, value=value, idempotency_key=f"run:{uuid.uuid4().hex}",
                    transaction_context=f"run:{tool_id}:{digest}", cell_id=cell_id, writer_epoch=writer_epoch, now=now,
                )  # fmt: skip
            except ValueError as e:
                raise MachineError(str(e), "the mandate cannot cover this run") from e

    async def decide(q: Any) -> dict[str, Any]:
        codes: list[str] = []
        valid_until: str | None = None
        if q.mandate_id:
            check = await check_for_decision(
                conn, q.mandate_id, executor_id=q.subject_id, represented_id=q.represented_principal_id, action=q.action, resource=f"{q.resource_type}:{q.resource_id}", tool=q.tool_id, now=now,
            )  # fmt: skip
            if check is None:
                codes.append("MANDATE_MISSING")
            else:
                valid_until = check.valid_until.isoformat()
                if not check.active:
                    codes.append("MANDATE_NOT_ACTIVE")
                if not check.in_scope:
                    codes.append("MANDATE_SCOPE_EXCEEDED")
                if not check.tool_allowed:
                    codes.append("MANDATE_TOOL_NOT_ALLOWED")
        return {
            "decision": not codes,
            "context": {
                "decision_id": person_decision_id,
                "valid_until": valid_until,
                "reason_codes": codes,
            },
        }

    call = gateway.ToolCall(
        agent_id=agent_id, tool_id=tool_id, resource_type="agent", resource_id=agent_id, arguments_digest=digest, represented_principal_id=represented_principal_id, purpose=purpose,
        mandate_id=mandate_id, approval_request_id=None, reservation_id=reservation_id, value=value,
    )  # fmt: skip
    result = await gateway.authorize_tool_call(
        conn, tenant_id, call, decide=decide, sign=sign, issuer=issuer, action_catalogued=action_catalogued, now=now, receipt_sign=receipt_sign,
    )  # fmt: skip
    if not result.allowed:
        if reservation_id:
            await settle(
                "RELEASE", reservation_id
            )  # the capacity held for a run that never started is given back
        return {
            "allowed": False,
            "codes": list(result.codes),
            "approval_context": result.approval_context,
        }
    assert result.grant is not None
    done = await builtin_tools.execute(
        conn, tenant_id, caller_agent_id=agent_id, grant=result.grant, arguments=arguments, verify=verify, settle=settle, sign=receipt_sign, issuer=issuer, now=now,
    )  # fmt: skip
    run_id = await register_store.insert_run(
        conn,
        tenant_id,
        agent_id=agent_id,
        tool_id=tool_id,
        action_id=done["action"]["action_id"],
        started_by=started_by,
        outcome=done["outcome"],
    )
    return {"allowed": True, "run_id": run_id, "started_by": started_by, **done}
