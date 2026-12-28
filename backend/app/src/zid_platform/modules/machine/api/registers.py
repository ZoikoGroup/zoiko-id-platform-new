"""The registers the platform's own agent tools act on: vendor bills to approve and the purchase requests agents recorded.

    POST /v1/machine/bills                people: add a vendor bill that an agent may later approve   (machine.agent.manage)
    GET  /v1/machine/bills                people: the bills and whether each is approved               (machine.agent.read)
    GET  /v1/machine/purchase-requests    people: the purchase requests agents recorded                (machine.agent.read)
    POST /v1/machine/agents/{id}/tool-runs  people: start an agent on one of the platform's tools         (the tool's own action)
    POST /v1/machine/payables/bills/run-agent  people: start the company's bill agent on the waiting bills  (invoice.approve on that agent)
    GET  /v1/machine/tool-runs            people: who started which agent on which tool                  (machine.agent.read)

A bill is added by a person, never by the agent that approves it. Nothing here moves money.
"""

from __future__ import annotations

import re
from datetime import UTC, datetime
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Query, Request
from pydantic import BaseModel, ConfigDict, Field
from zid_db import tenant_transaction
from zid_errors import ErrorDetail, ZidError

from zid_platform.api_auth import Caller, authenticated_caller, cell_writer_epoch, request_engine
from zid_platform.modules.commercial.ports import require_feature
from zid_platform.modules.evidence.ports import sign_evidence
from zid_platform.modules.machine.application import (
    payables,
    payables_audit,
    run_metering,
    tool_runs,
)
from zid_platform.modules.machine.domain import builtin_tools as bt
from zid_platform.modules.machine.domain.agents import MachineError
from zid_platform.modules.machine.domain.payables import PayablesError
from zid_platform.modules.machine.domain.tool_gateway import GRANT_TYP
from zid_platform.modules.machine.infrastructure import (
    machine_store,
    payables_store,
    register_store,
)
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
    """Kept for existing clients: the same as POST /v1/machine/payables/bills (CR-190)."""
    if "workload" in caller.scope:
        raise ZidError(
            "BILL_FORBIDDEN",
            "A bill is added by a person, never by an agent: the agent that approves a bill cannot also add it.",
            http_status=403,
        )
    try:
        async with tenant_transaction(request_engine(request), caller.ctx) as conn:
            await _plan(conn, request)
            await protected_action(
                conn, caller, action="payables.bill.create", resource="invoice:*"
            )
            return await payables.add_bill(
                conn,
                caller.ctx.tenant_id or "",
                body.model_dump(),
                by=caller.ctx.principal_id or "",
            )
    except PayablesError as e:
        raise ZidError(
            "BILL_INVALID" if e.code == "ARGUMENT_INVALID" else e.code,
            e.detail or e.code,
            http_status=422 if e.code == "ARGUMENT_INVALID" else 409,
        ) from e


@router.get("/bills")
async def list_bills(request: Request, caller: CallerDep) -> dict[str, Any]:
    async with tenant_transaction(request_engine(request), caller.ctx) as conn:
        await protected_action(conn, caller, action="machine.agent.read", resource="agent:*")
        return {"bills": await payables_store.list_bills(conn)}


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


def _machine_error(e: MachineError) -> ZidError:
    status = (
        404
        if e.code.endswith("NOT_FOUND")
        else 422
        if e.code.endswith("_INVALID") or e.code.startswith("MANDATE_")
        else 409
    )
    return ZidError(e.code, str(e), http_status=status)


async def _run_env(request: Request, conn: Any, tenant: str, settings: Any) -> dict[str, Any]:
    """What every tool run signs, verifies and settles with: the cell's token keyring, the evidence signer and this writer's epoch."""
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

    return {
        "sign": lambda claims, typ: settings.keyring.sign(claims, typ=typ),
        "receipt_sign": sign_evidence,
        "verify": lambda token: settings.keyring.verify(token, typ=GRANT_TYP)[1],
        "issuer": settings.issuer,
        "action_catalogued": lambda a: a in catalog(),
        "settle": settle,
        "cell_id": cell,
        "writer_epoch": epoch,
    }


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
            env = await _run_env(request, conn, tenant, settings)
            out = await tool_runs.run_tool(
                conn, tenant, agent_id=agent_id, started_by=caller.ctx.principal_id or "", person_decision_id=decision.decision_id, tool_id=body.tool_id, arguments=body.arguments,
                mandate_id=body.mandate_id, represented_principal_id=body.represented_principal_id, purpose=body.purpose, **env,
            )  # fmt: skip
    except MachineError as e:
        raise _machine_error(e) from e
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


BILL_RUN_MAX = 50
_UUID = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")


class BillRunBody(BaseModel):
    """Which waiting bills the company's bill agent looks at; none named means the oldest waiting ones, up to fifty."""

    model_config = ConfigDict(extra="forbid")
    bill_ids: list[str] | None = Field(default=None, max_length=BILL_RUN_MAX)


@router.post("/payables/bills/run-agent")
async def run_bill_agent(body: BillRunBody, request: Request, caller: CallerDep) -> dict[str, Any]:
    """CR-190: a person starts the company's bill agent (the one the payables policy names, with its mandate) on the bills waiting for a decision.

    One start, one decision of the person's for `invoice.approve` on that agent; each bill is then its own tool run, in its own savepoint, with
    every gateway and mandate check. A bill the agent may not approve goes to people, as in a single run. The agent is never started without a person.
    """
    if "workload" in caller.scope:
        raise ZidError(
            "TOOL_RUN_FORBIDDEN",
            "An agent is started by a person, never by another agent.",
            http_status=403,
        )
    results: list[dict[str, Any]] = []
    agent_id: str | None = None
    try:
        async with tenant_transaction(request_engine(request), caller.ctx) as conn:
            await _plan(conn, request)
            policy, _ = await payables_store.load_policy(conn)
            agent_id = policy.auto_run_agent_id
            if not (agent_id and policy.auto_run_mandate_id and policy.auto_run_represented_id):
                raise ZidError(
                    "BILL_AGENT_NOT_SET",
                    "Choose the bill agent, its mandate and the person it acts for in the payables settings first.",
                    http_status=409,
                )
            if body.bill_ids is None:
                ids = await payables_store.pending_bills(conn, limit=BILL_RUN_MAX)
            else:
                ids = list(dict.fromkeys(b.strip().lower() for b in body.bill_ids))
            results = await bill_agent_runs(conn, request, caller, policy, ids)
    except MachineError as e:
        raise _machine_error(e) from e
    return {
        "agent_id": agent_id,
        "runs": results,
        "approved": sum(1 for r in results if r.get("outcome") == "EXECUTED"),
        "sent_to_people": sum(1 for r in results if r.get("sent_to_people")),
        "not_run": sum(1 for r in results if "error" in r),
    }


async def bill_agent_runs(
    conn: Any, request: Request, caller: Caller, policy: Any, ids: list[str]
) -> list[dict[str, Any]]:
    """The company's bill agent on these bills, started by `caller`: one decision of the person's for `invoice.approve` on that agent, then each bill
    is its own tool run in its own savepoint, with every gateway and mandate check. Used by "Run bill agent" and by the automatic run when a person
    makes a bill ready (CR-191). The caller is a person; the policy names the agent, its mandate and the person it acts for."""
    settings = getattr(request.app.state, "token_settings", None)
    if settings is None:
        raise ZidError("UNAUTHENTICATED", "No token issuer is configured.", http_status=503)
    tenant = caller.ctx.tenant_id or ""
    agent_id = policy.auto_run_agent_id
    tool = (await machine_store.load_tools(conn)).get(bt.INVOICES_APPROVE)
    if tool is None:
        raise MachineError("TOOL_NOT_FOUND", "this tool is not registered")
    decision = await protected_action(
        conn, caller, action=tool.canonical_action, resource=f"agent:{agent_id}"
    )
    env = await _run_env(request, conn, tenant, settings)
    results: list[dict[str, Any]] = []
    for bill_id in ids:
        if not _UUID.match(bill_id):
            results.append({"bill_id": bill_id, "error": "ARGUMENT_INVALID"})
            continue
        bill = await payables_store.get_bill(conn, bill_id, lock=False)
        if bill is None or bill["status"] != "PENDING":
            results.append({"bill_id": bill_id, "error": "BILL_NOT_WAITING"})
            continue
        try:
            async with conn.begin_nested():
                out = await tool_runs.run_tool(
                    conn, tenant, agent_id=agent_id, started_by=caller.ctx.principal_id or "", person_decision_id=decision.decision_id,
                    tool_id=bt.INVOICES_APPROVE, arguments={"bill_id": bill_id}, mandate_id=policy.auto_run_mandate_id,
                    represented_principal_id=policy.auto_run_represented_id, purpose="bill-agent", **env,
                )  # fmt: skip
        except MachineError as e:
            results.append({"bill_id": bill_id, "error": e.code})
            continue
        if not out["allowed"]:
            results.append({"bill_id": bill_id, "error": "TOOL_RUN_DENIED", "codes": out["codes"]})
            continue
        res = out.get("result") or {}
        if out["outcome"] == "EXECUTED":
            await audit_if_approved(conn, request, caller, "bill", bill_id)
        results.append(
            {
                "bill_id": bill_id,
                "run_id": out["run_id"],
                "outcome": out["outcome"],
                "sent_to_people": bool(res.get("sent_to_people")),
            }
        )
    return results


async def purchase_agent_run(
    conn: Any, request: Request, caller: Caller, policy: Any, request_id: str
) -> dict[str, Any]:
    """CR-208: the company's purchase agent on one request a person just asked for, started by that person with their own decision for
    `purchase.approve` on that agent. The agent approves inside the purchase limit; the gateway and mandate checks are those of any tool run."""
    settings = getattr(request.app.state, "token_settings", None)
    if settings is None:
        raise ZidError("UNAUTHENTICATED", "No token issuer is configured.", http_status=503)
    tenant = caller.ctx.tenant_id or ""
    agent_id = policy.purchase_agent_id
    tool = (await machine_store.load_tools(conn)).get(bt.PURCHASES_APPROVE)
    if tool is None:
        raise MachineError("TOOL_NOT_FOUND", "this tool is not registered")
    decision = await protected_action(
        conn, caller, action=tool.canonical_action, resource=f"agent:{agent_id}"
    )
    env = await _run_env(request, conn, tenant, settings)
    return await tool_runs.run_tool(
        conn, tenant, agent_id=agent_id, started_by=caller.ctx.principal_id or "", person_decision_id=decision.decision_id,
        tool_id=bt.PURCHASES_APPROVE, arguments={"request_id": request_id}, mandate_id=policy.purchase_mandate_id,
        represented_principal_id=policy.purchase_represented_id, purpose="purchase-agent", **env,
    )  # fmt: skip


async def audit_agent_run(
    conn: Any, request: Request, caller: Caller, policy: Any, kind: str, item_id: str
) -> dict[str, Any]:
    """CR-208: the company's audit agent reads one approved item's trail (`evidence.lookup`), then the fixed rules give the verdict."""
    settings = getattr(request.app.state, "token_settings", None)
    if settings is None:
        raise ZidError("UNAUTHENTICATED", "No token issuer is configured.", http_status=503)
    tenant = caller.ctx.tenant_id or ""
    agent_id = policy.audit_agent_id
    tool = (await machine_store.load_tools(conn)).get(bt.EVIDENCE_LOOKUP)
    if tool is None:
        raise MachineError("TOOL_NOT_FOUND", "this tool is not registered")
    await payables_audit.approved_item(conn, kind, item_id)
    decision = await protected_action(
        conn, caller, action=tool.canonical_action, resource=f"agent:{agent_id}"
    )
    env = await _run_env(request, conn, tenant, settings)
    run = await tool_runs.run_tool(
        conn, tenant, agent_id=agent_id, started_by=caller.ctx.principal_id or "", person_decision_id=decision.decision_id,
        tool_id=bt.EVIDENCE_LOOKUP, arguments={"target_type": payables_audit.TARGETS[kind], "target_ref": item_id, "limit": bt.LOOKUP_LIMIT_MAX},
        mandate_id=None, represented_principal_id=None, purpose="audit-agent", **env,
    )  # fmt: skip
    if not run["allowed"]:
        return {"ran": False, "reason": "TOOL_RUN_DENIED", "codes": run["codes"]}
    if run["outcome"] != "EXECUTED":
        return {"ran": False, "reason": (run.get("result") or {}).get("error", "FAILED")}
    verdict = await payables_audit.record_verdict(
        conn, tenant, kind, item_id, records=int(run["result"]["total"]), agent_id=agent_id, action_id=run["action"]["action_id"],
        now=datetime.now(UTC),
    )  # fmt: skip
    return {"ran": True, "run_id": run["run_id"], **verdict}


async def audit_if_approved(
    conn: Any, request: Request, caller: Caller, kind: str, item_id: str
) -> None:
    """Right after an approval, the audit agent (when the company chose one) checks it. Never raises: the approval already happened, and
    "Check this" on the item runs the check again and says why it did not."""
    policy, _ = await payables_store.load_policy(conn)
    if not policy.audit_agent_id:
        return
    try:
        async with conn.begin_nested():
            await audit_agent_run(conn, request, caller, policy, kind, item_id)
    except (ZidError, MachineError, PayablesError):
        return


@router.get("/agent-usage")
async def agent_usage(
    request: Request,
    caller: CallerDep,
    month: Annotated[str, Query(pattern=r"^\d{4}-(0[1-9]|1[0-2])$")],
) -> dict[str, Any]:
    """The month's runs and the mandate limits in use, agent by agent, for the Usage page."""
    year, mon = int(month[:4]), int(month[5:])
    start = datetime(year, mon, 1, tzinfo=UTC)
    end = datetime(year + mon // 12, mon % 12 + 1, 1, tzinfo=UTC)
    async with tenant_transaction(request_engine(request), caller.ctx) as conn:
        await protected_action(conn, caller, action="machine.agent.read", resource="agent:*")
        items = await run_metering.agent_usage(conn, start, end, datetime.now(UTC))
    return {"month": month, "agents": items}


@router.get("/tool-runs")
async def list_tool_runs(request: Request, caller: CallerDep) -> dict[str, Any]:
    async with tenant_transaction(request_engine(request), caller.ctx) as conn:
        await protected_action(conn, caller, action="machine.agent.read", resource="agent:*")
        return {"runs": await register_store.list_runs(conn)}
