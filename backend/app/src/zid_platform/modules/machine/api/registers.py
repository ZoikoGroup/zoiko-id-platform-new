"""The registers the platform's own agent tools act on: vendor bills to approve and the purchase requests agents recorded.

    POST /v1/machine/bills                people: add a vendor bill that an agent may later approve   (machine.agent.manage)
    GET  /v1/machine/bills                people: the bills and whether each is approved               (machine.agent.read)
    GET  /v1/machine/purchase-requests    people: the purchase requests agents recorded                (machine.agent.read)
    POST /v1/machine/agents/{id}/tool-runs  people: start an agent on one of the platform's tools         (the tool's own action)
    GET  /v1/machine/tool-runs            people: who started which agent on which tool                  (machine.agent.read)

A bill is added by a person, never by the agent that approves it. Nothing here moves money.
"""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, ConfigDict, Field
from zid_db import tenant_transaction
from zid_errors import ErrorDetail, ZidError

from zid_platform.api_auth import Caller, authenticated_caller, cell_writer_epoch, request_engine
from zid_platform.modules.commercial.ports import require_feature
from zid_platform.modules.evidence.ports import sign_evidence
from zid_platform.modules.machine.application import tool_runs
from zid_platform.modules.machine.domain import builtin_tools as bt
from zid_platform.modules.machine.domain.agents import MachineError
from zid_platform.modules.machine.domain.tool_gateway import GRANT_TYP
from zid_platform.modules.machine.infrastructure import machine_store, register_store
from zid_platform.modules.mandate.ports import settle_for_action
from zid_platform.protected import catalog, protected_action

router = APIRouter(prefix="/v1/machine", tags=["agent-registers"])
CallerDep = Annotated[Caller, Depends(authenticated_caller)]


async def _plan(conn: Any, request: Request) -> None:
    """Adding a bill or starting an agent is agent work: it needs the agent identities feature (Business and above), the same as registering an agent. Reading never does."""
    mode = getattr(
        request.app.state,
        "agent_plan_enforcement",
        getattr(request.app.state, "commercial_enforcement", "shadow"),
    )
    await require_feature(conn, "advanced.agent-workload-identities", enforcement=mode)


class BillBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    vendor: str = Field(min_length=1, max_length=160)
    reference: str = Field(min_length=1, max_length=80)
    amount: str = Field(min_length=1, max_length=40)
    currency: str = Field(pattern=r"^[A-Z]{3}$")


@router.post("/bills", status_code=201)
async def add_bill(body: BillBody, request: Request, caller: CallerDep) -> dict[str, Any]:
    if "workload" in caller.scope:
        raise ZidError(
            "BILL_FORBIDDEN",
            "A bill is added by a person, never by an agent: the agent that approves a bill cannot also add it.",
            http_status=403,
        )
    try:
        amount, currency = bt.money({"amount": body.amount, "currency": body.currency})
    except bt.ToolArgumentError as e:
        raise ZidError("BILL_INVALID", e.detail, http_status=422) from e
    async with tenant_transaction(request_engine(request), caller.ctx) as conn:
        await _plan(conn, request)
        await protected_action(conn, caller, action="machine.agent.manage", resource="agent:*")
        bill = await register_store.insert_bill(
            conn, caller.ctx.tenant_id or "", vendor=" ".join(body.vendor.split()), reference=" ".join(body.reference.split()), amount=amount, currency=currency,
            created_by=caller.ctx.principal_id or "",
        )  # fmt: skip
    if bill is None:
        raise ZidError(
            "BILL_EXISTS", "This vendor already has a bill with this reference.", http_status=409
        )
    return bill


@router.get("/bills")
async def list_bills(request: Request, caller: CallerDep) -> dict[str, Any]:
    async with tenant_transaction(request_engine(request), caller.ctx) as conn:
        await protected_action(conn, caller, action="machine.agent.read", resource="agent:*")
        return {"bills": await register_store.list_bills(conn)}


@router.get("/purchase-requests")
async def list_purchase_requests(request: Request, caller: CallerDep) -> dict[str, Any]:
    async with tenant_transaction(request_engine(request), caller.ctx) as conn:
        await protected_action(conn, caller, action="machine.agent.read", resource="agent:*")
        return {"purchase_requests": await register_store.list_requests(conn)}


class ToolRunBody(BaseModel):
    """A person tells the agent what to do. The agent is in the path, never in the body."""

    model_config = ConfigDict(extra="forbid")
    tool_id: str = Field(min_length=3, max_length=128)
    arguments: dict[str, Any]
    mandate_id: str | None = Field(default=None, min_length=36, max_length=36)
    represented_principal_id: str | None = Field(default=None, min_length=36, max_length=36)
    purpose: str | None = Field(default=None, max_length=128)


@router.post("/agents/{agent_id}/tool-runs")
async def start_tool_run(
    agent_id: str, body: ToolRunBody, request: Request, caller: CallerDep
) -> dict[str, Any]:
    """Start an agent on one of the platform's own tools. The person needs authority for the tool's action; the agent still has to pass every gateway check."""
    if "workload" in caller.scope:
        raise ZidError(
            "TOOL_RUN_FORBIDDEN",
            "An agent is started by a person, never by another agent.",
            http_status=403,
        )
    settings = getattr(request.app.state, "token_settings", None)
    if settings is None:
        raise ZidError("UNAUTHENTICATED", "No token issuer is configured.", http_status=503)
    tenant = caller.ctx.tenant_id or ""
    try:
        async with tenant_transaction(request_engine(request), caller.ctx) as conn:
            await _plan(conn, request)
            tool = (await machine_store.load_tools(conn)).get(body.tool_id)
            if tool is None:
                raise MachineError("TOOL_NOT_FOUND", "this tool is not registered")
            decision = await protected_action(
                conn, caller, action=tool.canonical_action, resource=f"agent:{agent_id}"
            )
            cell, epoch = await cell_writer_epoch(request, conn, tenant)

            async def settle(effect: str, reservation_id: str) -> tuple[str, str | None]:
                return await settle_for_action(
                    conn,
                    tenant_id=tenant,
                    reservation_id=reservation_id,
                    effect=effect,
                    cell_id=cell,
                    writer_epoch=epoch,
                    now=datetime.now(UTC),
                )

            out = await tool_runs.run_tool(
                conn, tenant, agent_id=agent_id, started_by=caller.ctx.principal_id or "", person_decision_id=decision.decision_id, tool_id=body.tool_id, arguments=body.arguments,
                mandate_id=body.mandate_id, represented_principal_id=body.represented_principal_id, purpose=body.purpose, sign=lambda claims, typ: settings.keyring.sign(claims, typ=typ),
                receipt_sign=sign_evidence, verify=lambda token: settings.keyring.verify(token, typ=GRANT_TYP)[1], issuer=settings.issuer, action_catalogued=lambda a: a in catalog(),
                settle=settle, cell_id=cell, writer_epoch=epoch,
            )  # fmt: skip
    except MachineError as e:
        status = (
            404
            if e.code.endswith("NOT_FOUND")
            else 422
            if e.code.endswith("_INVALID") or e.code.startswith("MANDATE_")
            else 409
        )
        raise ZidError(e.code, str(e), http_status=status) from e
    if not out["allowed"]:
        details = [ErrorDetail(issue=c) for c in out["codes"]]
        if out.get("approval_context"):
            details.append(ErrorDetail(field="approval_context", issue=out["approval_context"]))
        raise ZidError(
            "TOOL_RUN_DENIED",
            "The agent may not run this tool now.",
            http_status=403,
            details=details,
        )
    return out


@router.get("/tool-runs")
async def list_tool_runs(request: Request, caller: CallerDep) -> dict[str, Any]:
    async with tenant_transaction(request_engine(request), caller.ctx) as conn:
        await protected_action(conn, caller, action="machine.agent.read", resource="agent:*")
        return {"runs": await register_store.list_runs(conn)}
