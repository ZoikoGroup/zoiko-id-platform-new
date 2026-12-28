"""Run the platform's own tools after the gateway has authorized them (evidence.lookup, invoices.approve, purchases.create, payments.prepare).

The gateway decides and signs a grant. For a tool whose server is a third party that server redeems the grant and acts. For these three the platform is the
server: this module redeems the grant AS the tool's registered server, runs the tool, and reports the outcome, so the same one-use grant, the same chain
re-check at execution, the same freeze and the same signed receipt apply as for any tool. Nothing here decides who may act: no grant, no run.

Arguments are checked before the grant is spent. A tool that cannot do what was asked (no such bill, already approved) reports FAILED, which is a final,
honest outcome with a receipt; it is never dressed as success.
"""

from __future__ import annotations

from collections.abc import Mapping
from datetime import UTC, datetime
from typing import Any

from sqlalchemy.ext.asyncio import AsyncConnection

from zid_platform.modules.machine.application import (
    payables,
    payables_orders,
    payables_payments,
    tool_actions,
)
from zid_platform.modules.machine.application import tool_gateway as gateway
from zid_platform.modules.machine.domain import builtin_tools as bt
from zid_platform.modules.machine.domain.agents import MachineError, ToolStatus
from zid_platform.modules.machine.domain.payables import PayablesError
from zid_platform.modules.machine.domain.tool_gateway import args_digest
from zid_platform.modules.machine.infrastructure import action_store, machine_store, register_store
from zid_platform.modules.mandate.ports import reservation_state


async def _run(
    conn: AsyncConnection, tenant_id: str, tool_id: str, args: Mapping[str, Any], *, agent_id: str, on_behalf_of: str | None, action: Mapping[str, Any], now: datetime,
    hold_refused: str | None = None,
) -> tuple[str, str, dict[str, Any]]:  # fmt: skip
    """(outcome, downstream reference, result the agent gets back)."""
    if tool_id == bt.EVIDENCE_LOOKUP:
        from zid_platform.modules.evidence.ports import (
            audit_timeline,  # lazy: ports of another module, kept out of import time
        )

        rows = await audit_timeline(conn, args["target_type"], args["target_ref"])
        keep = (
            "event_type",
            "action",
            "outcome",
            "reason_code",
            "evidence_class",
            "record_hash",
            "occurred_at",
        )
        records = [
            {k: (str(r[k]) if r.get(k) is not None else None) for k in keep}
            for r in rows[-args["limit"] :]
        ]
        return "EXECUTED", f"records:{len(records)}", {"records": records, "total": len(rows)}
    if tool_id == bt.INVOICES_APPROVE:
        held = (
            await reservation_state(conn, str(action["reservation_id"]))
            if action.get("reservation_id")
            else None
        )
        return await payables.agent_decides(
            conn, tenant_id, args["bill_id"], agent_id=agent_id, on_behalf_of=on_behalf_of, action={**action, "hold_refused": hold_refused}, held=held, now=now,
        )  # fmt: skip
    if tool_id == bt.PURCHASES_APPROVE:
        held = (
            await reservation_state(conn, str(action["reservation_id"]))
            if action.get("reservation_id")
            else None
        )
        return await payables_orders.agent_decides(
            conn, tenant_id, args["request_id"], agent_id=agent_id, on_behalf_of=on_behalf_of, action=action, held=held, now=now,
        )  # fmt: skip
    if tool_id == bt.PAYMENTS_PREPARE:
        try:
            async with conn.begin_nested():  # a refused batch leaves nothing half-written behind
                batch = await payables_payments.prepare(
                    conn,
                    tenant_id,
                    args,
                    by=agent_id,
                    by_type="AGENT",
                    action_id=str(action["action_id"]),
                    now=now,
                )
        except PayablesError as e:
            return "FAILED", e.code, {"error": e.code, "detail": e.detail}
        return (
            "EXECUTED",
            f"batch:{batch['batch_id']}",
            {
                "batch_id": batch["batch_id"],
                "status": batch["status"],
                "bills": batch["bill_count"],
                "total": batch["total"],
            },
        )
    made = await register_store.insert_request(
        conn, tenant_id, vendor=args["vendor"], description=args["description"], amount=args["amount"], currency=args["currency"], agent_id=agent_id,
        on_behalf_of=on_behalf_of, mandate_id=str(action["mandate_id"]) if action["mandate_id"] else None, action_id=str(action["action_id"]),
    )  # fmt: skip
    if made is None:
        return "FAILED", "REQUEST_ALREADY_RECORDED", {"error": "REQUEST_ALREADY_RECORDED"}
    await payables_orders.agent_requested(
        conn, tenant_id, made, agent_id=agent_id, action_id=str(action["action_id"]), now=now
    )
    return (
        "EXECUTED",
        f"request:{made['request_id']}",
        {"request_id": made["request_id"], "status": made["status"]},
    )


async def execute(
    conn: AsyncConnection, tenant_id: str, *, caller_agent_id: str, grant: str, arguments: Mapping[str, Any], verify: gateway.Verify, settle: tool_actions.Settle,
    sign: tool_actions.Sign, issuer: str, now: datetime | None = None, hold_refused: str | None = None,
) -> dict[str, Any]:  # fmt: skip
    now = now or datetime.now(UTC)
    try:
        claims = verify(grant)
    except Exception as e:
        raise MachineError("TOOL_GRANT_INVALID", "this is not a grant this service signed") from e
    tool_id = str(claims.get("tool_id", ""))
    if tool_id not in bt.BUILTIN_TOOLS:
        raise MachineError(
            "TOOL_NOT_BUILTIN",
            f"{tool_id or 'this tool'} is not run by the platform; its own server redeems the grant",
        )
    chain = claims.get("agent_chain")
    if not isinstance(chain, list) or not chain or chain[0] != caller_agent_id:
        raise MachineError(
            "TOOL_GRANT_AGENT", "this grant was issued to another agent"
        )  # a leaked grant is worthless to anyone else
    tool = (await machine_store.load_tools(conn)).get(tool_id)
    if (
        tool is None
        or tool.status is not ToolStatus.ACTIVE
        or tool.server_principal_id != claims.get("aud")
    ):
        raise MachineError(
            "TOOL_GRANT_AUDIENCE",
            "the tool is not active under the server this grant was issued for",
        )
    try:
        args = bt.check(tool_id, arguments)
    except bt.ToolArgumentError as e:
        raise MachineError("TOOL_CALL_INVALID", f"{e.code}: {e.detail}") from e
    redeemed = await gateway.redeem_grant(
        conn,
        tenant_id,
        grant=grant,
        server_id=tool.server_principal_id,
        arguments_digest=args_digest(arguments),
        verify=verify,
        now=now,
    )
    if not redeemed.ok:
        raise MachineError(redeemed.code or "TOOL_GRANT_REFUSED", "this grant cannot be redeemed")
    action_id = str(claims["jti"])
    action = await action_store.get_action(conn, action_id)
    if action is None:
        raise MachineError("TOOL_ACTION_NOT_FOUND", "no action was recorded for this grant")
    if tool_id != bt.EVIDENCE_LOOKUP:
        kind, ref = bt.resource_for(tool_id, args)
        if str(action["resource"]) != f"{kind}:{ref}":
            # the grant was decided for another resource (a mandate scoped to one bill cannot be spent on another): nothing runs
            raise MachineError(
                "TOOL_GRANT_RESOURCE", f"this grant is for {action['resource']}, not {kind}:{ref}"
            )
    on_behalf_of = (redeemed.call or {}).get("on_behalf_of")
    outcome, ref, result = await _run(
        conn,
        tenant_id,
        tool_id,
        args,
        agent_id=caller_agent_id,
        on_behalf_of=on_behalf_of,
        action=action,
        now=now,
        hold_refused=hold_refused,
    )
    finished = await tool_actions.finalize(
        conn, tenant_id, server_id=tool.server_principal_id, action_id=action_id, outcome=outcome, downstream_ref=ref, settle=settle, sign=sign, issuer=issuer, now=now,
    )  # fmt: skip
    return {"tool_id": tool_id, "outcome": outcome, "result": result, "action": finished}
