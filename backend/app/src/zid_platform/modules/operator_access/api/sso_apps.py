"""Partner app review, operator plane (CR-214 step C6).

    GET  /v1/sso/apps/queue                      apps waiting for production approval, oldest first: ids and dates only
    GET  /v1/sso/apps/{client_id}                one app's status and the evidence submitted for it
    POST /v1/sso/apps/{client_id}:approve        approve a submission
    POST /v1/sso/apps/{client_id}:reject         reject it, with the reason
    POST /v1/sso/apps/{client_id}:suspend        stop the app at once, with the reason
    POST /v1/sso/apps/{client_id}:reinstate      let a suspended app work again

All need `sso.app.review`. The reviewer is never the person who submitted the app. Each view and each action is a
protected audit record; the reason is kept with the app's own record, not in the audit details. The app is worked
under its own tenant's scope.
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Path, Query, Request
from pydantic import BaseModel, ConfigDict, Field
from zid_db import in_tenant, tenant_transaction

from zid_platform.api_auth import request_engine
from zid_platform.modules.operator_access.ports import require_operator
from zid_platform.operator_actions import Actions

CAPABILITY = "sso.app.review"


class _Session:
    """The session module's public interface, imported on first use (avoids a dependency cycle at import time)."""

    def __getattr__(self, name: str) -> Any:
        import zid_platform.modules.session.ports as ports  # noqa: PLR0402

        return getattr(ports, name)


session = _Session()
ClientPath = Annotated[str, Path(min_length=1, max_length=256)]
OperatorDep = Annotated[Any, Depends(require_operator)]

router = APIRouter(tags=["sso-app-review"])

actions = Actions(
    namespace=uuid.UUID("9a1e7c52-3b0d-4f86-8d2a-64c1e5b7f093"),
    refused_event="sso.app.review.refused",
    status={
        "APP_NOT_FOUND": 404,
        "APPROVAL_NOT_SUBMITTED": 409,
        "APP_RETIRED": 409,
        "APP_NOT_ACTIVE": 409,
        "APP_NOT_SUSPENDED": 409,
        "REASON_REQUIRED": 422,
        "REVIEWER_IS_SUBMITTER": 403,
    },
    errors=lambda: (session.ApprovalError,),
    refused_code="SSO_APP_REVIEW_REFUSED",
    capability_hint="the partner app review capability",
)


class NoteIn(BaseModel):
    model_config = ConfigDict(extra="forbid")


class ReasonIn(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    reason: str = Field(min_length=10, max_length=1000)


async def _tenant_of(request: Request, client_id: str) -> str:
    tenant = await session.client_tenant(request_engine(request), client_id)
    if tenant is None:
        raise session.ApprovalError("APP_NOT_FOUND", "There is no such app.")
    return str(tenant)


@router.get("/v1/sso/apps/queue")
async def queue(
    request: Request,
    op: OperatorDep,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
) -> dict[str, Any]:
    async with tenant_transaction(request_engine(request), request.state.operator_ctx) as conn:
        await actions.need(conn, op, CAPABILITY, "regulatory:sso_app:queue")
        return {"items": await session.approval_queue(conn, limit=limit)}


@router.get("/v1/sso/apps/{client_id}")
async def app(client_id: ClientPath, request: Request, op: OperatorDep) -> dict[str, Any]:
    async with tenant_transaction(request_engine(request), request.state.operator_ctx) as conn:
        await actions.need(conn, op, CAPABILITY, f"regulatory:sso_app:{client_id}")
        try:
            tenant = await _tenant_of(request, client_id)
            async with in_tenant(conn, tenant):
                view: dict[str, Any] = await session.approval_view(conn, client_id)
        except session.ApprovalError as e:
            raise actions.fail(e) from e
        await actions.audit(
            conn, op, event="sso.app.viewed", action="read", target_type="oauth_client", target=client_id,
            outcome="SUCCESS", now=datetime.now(UTC), details={"approval_status": view["approval_status"]}, once=False,
        )  # fmt: skip
        return view


async def _decide(
    request: Request, op: Any, client_id: str, action: str, reason: str | None
) -> dict[str, Any]:
    async def work(conn: Any, now: datetime) -> tuple[dict[str, Any], str, dict[str, Any]]:
        tenant = await _tenant_of(request, client_id)
        async with in_tenant(conn, tenant):
            decision = await session.approval_decide(
                conn,
                tenant_id=tenant,
                client_id=client_id,
                action=action,
                actor=str(op.principal_id),
                reason=reason,
                now=now,
            )
            view: dict[str, Any] = await session.approval_view(conn, client_id)
        # each decision is audited under its own id, so suspending an app a second time is recorded again
        return view, str(decision), {"client_id": client_id, "action": action}

    return await actions.act(
        request, op, event="sso.app.decided", action=action, capability=CAPABILITY, target_type="oauth_client", target=client_id, work=work,
    )  # fmt: skip


@router.post("/v1/sso/apps/{client_id}:approve")
async def approve(
    client_id: ClientPath, body: NoteIn, request: Request, op: OperatorDep
) -> dict[str, Any]:
    return await _decide(request, op, client_id, "approve", None)


@router.post("/v1/sso/apps/{client_id}:reject")
async def reject(
    client_id: ClientPath, body: ReasonIn, request: Request, op: OperatorDep
) -> dict[str, Any]:
    return await _decide(request, op, client_id, "reject", body.reason)


@router.post("/v1/sso/apps/{client_id}:suspend")
async def suspend(
    client_id: ClientPath, body: ReasonIn, request: Request, op: OperatorDep
) -> dict[str, Any]:
    return await _decide(request, op, client_id, "suspend", body.reason)


@router.post("/v1/sso/apps/{client_id}:reinstate")
async def reinstate(
    client_id: ClientPath, body: NoteIn, request: Request, op: OperatorDep
) -> dict[str, Any]:
    return await _decide(request, op, client_id, "reinstate", None)
