"""Where a person has got to in the identity wizard (CR-188). Only their own row; it holds the screen, the document type and the country, never a photograph or a personal detail.

GET    /v1/idv/progress    what was saved, or {"saved": false}
PUT    /v1/idv/progress    save the screen, the document type and the country
DELETE /v1/idv/progress    forget it (the wizard does this when a case is opened)
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, Request, Response
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import text
from zid_db import tenant_transaction
from zid_errors import ZidError

from zid_platform.api_auth import Caller, authenticated_caller, request_engine
from zid_platform.modules.verification.application.idv_media import keep_days

router = APIRouter(tags=["identity"])
CallerDep = Annotated[Caller, Depends(authenticated_caller)]
KEEP = timedelta(days=30)
Step = Literal["INTRO", "DETAILS", "HOW", "DOCUMENT", "DOCUMENT_PHOTO", "SELFIE", "REVIEW"]


class ProgressIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    step: Step
    doc_type: str = Field(default="", max_length=40, pattern=r"^[A-Za-z0-9_.-]*$")
    country: str = Field(default="", pattern=r"^([A-Za-z]{2})?$")


def _who(caller: Caller) -> tuple[str, str]:
    tenant, person = caller.ctx.tenant_id, caller.ctx.principal_id
    if not tenant or not person:
        raise ZidError("PRINCIPAL_REQUIRED", "Sign in to save your progress.", http_status=403)
    return tenant, person


@router.get("/v1/idv/progress")
async def get_progress(request: Request, caller: CallerDep) -> dict[str, Any]:
    tenant, person = _who(caller)
    async with tenant_transaction(request_engine(request), caller.ctx) as conn:
        row = (
            (
                await conn.execute(
                    text(
                        "SELECT step, doc_type, country, updated_at FROM verify.idv_wizard_progress WHERE tenant_id = :t AND principal_id = :p AND expires_at > :now"
                    ),
                    {"t": tenant, "p": person, "now": datetime.now(UTC)},
                )
            )
            .mappings()
            .first()
        )
    if row is None:
        return {"saved": False, "photos_kept_days": keep_days()}
    return {
        "saved": True,
        # said on the wizard before the person agrees (CR-212)
        "photos_kept_days": keep_days(),
        "step": row["step"],
        "doc_type": row["doc_type"],
        "country": row["country"],
        "updated_at": row["updated_at"].isoformat(),
    }


@router.put("/v1/idv/progress")
async def put_progress(body: ProgressIn, request: Request, caller: CallerDep) -> dict[str, Any]:
    tenant, person = _who(caller)
    now = datetime.now(UTC)
    async with tenant_transaction(request_engine(request), caller.ctx) as conn:
        await conn.execute(
            text(
                "INSERT INTO verify.idv_wizard_progress (tenant_id, principal_id, step, doc_type, country, updated_at, expires_at) "
                "VALUES (:t, :p, :s, :d, :c, :now, :exp) ON CONFLICT (tenant_id, principal_id) DO UPDATE "
                "SET step = :s, doc_type = :d, country = :c, updated_at = :now, expires_at = :exp"
            ),
            {
                "t": tenant,
                "p": person,
                "s": body.step,
                "d": body.doc_type,
                "c": body.country.upper(),
                "now": now,
                "exp": now + KEEP,
            },
        )
    return {
        "saved": True,
        "step": body.step,
        "doc_type": body.doc_type,
        "country": body.country.upper(),
        "updated_at": now.isoformat(),
    }


@router.delete("/v1/idv/progress", status_code=204)
async def delete_progress(request: Request, caller: CallerDep) -> Response:
    tenant, person = _who(caller)
    async with tenant_transaction(request_engine(request), caller.ctx) as conn:
        # the runtime role cannot delete: forgetting is lapsing the row at once and blanking what it held
        await conn.execute(
            text(
                "UPDATE verify.idv_wizard_progress SET step = 'INTRO', doc_type = '', country = '', expires_at = :now WHERE tenant_id = :t AND principal_id = :p"
            ),
            {"t": tenant, "p": person, "now": datetime.now(UTC)},
        )
    return Response(status_code=204)
