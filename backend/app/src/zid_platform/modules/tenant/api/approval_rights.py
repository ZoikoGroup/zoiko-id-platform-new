"""Approval rights (CR-195): an Owner lets a member approve bills, purchases or payments up to a limit, for a time.

GET  /v1/tenant/approval-rights                    the approval rights in force in the company, and what can be given
POST /v1/tenant/approval-rights                    give one to an active member (an Owner; a limit and an end date are always set)
POST /v1/tenant/approval-rights/{grant}:revoke     take one back at once
GET  /v1/tenant/approval-rights/me                 what the signed-in person was given (no company-wide permission needed)

Giving is an ordinary authority grant, a child of the Owner's own grant, so it can carry nothing the Owner does not hold. Nothing here lets a member approve a role grant,
an ownership transfer or billing access: those keep their own independent approval.
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, ConfigDict, Field
from zid_db import tenant_transaction
from zid_errors import ZidError

from zid_platform.api_auth import Caller, authenticated_caller, request_engine
from zid_platform.modules.authority.ports import AuthorityError
from zid_platform.modules.tenant.application import approval_rights as service
from zid_platform.modules.tenant.domain.approval_rights import (
    DEFAULT_DAYS,
    KINDS,
    MAX_DAYS,
    ApprovalRightsError,
)
from zid_platform.protected import catalog, protected_action

router = APIRouter(prefix="/v1/tenant/approval-rights", tags=["tenant"])
CallerDep = Annotated[Caller, Depends(authenticated_caller)]


class GiveBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    grantee_principal_id: uuid.UUID
    kinds: list[str] = Field(min_length=1, max_length=len(KINDS))
    amount: str = Field(min_length=1, max_length=20)
    currency: str = Field(min_length=3, max_length=3)
    days: int | None = Field(default=None, ge=1, le=MAX_DAYS)


def _error(e: ApprovalRightsError) -> ZidError:
    status = (
        404
        if e.code.endswith("NOT_FOUND")
        else 403
        if e.code.endswith("OWNER_ONLY") or e.code.endswith("TO_GIVE")
        else 422
    )
    return ZidError(e.code, e.detail, http_status=status)


def _me(caller: Caller) -> str:
    if not caller.ctx.principal_id:
        raise ZidError(
            "UNAUTHENTICATED", "An authenticated principal is required.", http_status=401
        )
    return caller.ctx.principal_id


@router.get("")
async def list_rights(request: Request, caller: CallerDep) -> dict[str, Any]:
    async with tenant_transaction(request_engine(request), caller.ctx) as conn:
        await protected_action(
            conn, caller, action="authority.grant.read", resource="authority_grant:*"
        )
        items = await service.list_rights(conn)
    return {
        "items": items,
        "kinds": [{"kind": k, "label": label, "action": a} for k, (a, label) in KINDS.items()],
        "default_days": DEFAULT_DAYS,
        "max_days": MAX_DAYS,
    }


@router.get("/me")  # registered before "/{grant}", so "me" is never read as an id
async def my_rights(request: Request, caller: CallerDep) -> dict[str, Any]:
    """What the person may approve and up to how much. Their own, and nobody else's."""
    me = _me(caller)
    async with tenant_transaction(request_engine(request), caller.ctx) as conn:
        rights = [r for r in await service.list_rights(conn) if r["grantee_principal_id"] == me]
    return {"items": rights}


@router.post("", status_code=201)
async def give(body: GiveBody, request: Request, caller: CallerDep) -> dict[str, Any]:
    me, tenant = _me(caller), caller.ctx.tenant_id or ""
    async with tenant_transaction(request_engine(request), caller.ctx) as conn:
        await protected_action(
            conn, caller, action="authority.grant.delegate", resource="authority_grant:*"
        )
        try:
            return await service.give(
                conn,
                tenant,
                me,
                grantee_principal_id=str(body.grantee_principal_id),
                kinds=body.kinds,
                amount=body.amount,
                currency=body.currency,
                days=body.days,
                catalog=catalog(),
                now=datetime.now(UTC),
            )
        except ApprovalRightsError as e:
            raise _error(e) from e
        except AuthorityError as e:
            raise ZidError(e.code, str(e), http_status=422) from e


@router.post("/{grant_id}:revoke")
async def revoke(grant_id: uuid.UUID, request: Request, caller: CallerDep) -> dict[str, Any]:
    me, tenant = _me(caller), caller.ctx.tenant_id or ""
    async with tenant_transaction(request_engine(request), caller.ctx) as conn:
        await protected_action(
            conn, caller, action="authority.grant.delegate", resource=f"authority_grant:{grant_id}"
        )
        try:
            return await service.take_back(conn, tenant, me, str(grant_id))
        except ApprovalRightsError as e:
            raise _error(e) from e
