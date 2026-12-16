"""The signed-in operator's own profile, and how they change their sign-in email and password.

    GET  /operator/profile            who they are: sign-in email, principal, tenant, roles, status, this session
    POST /operator/profile/password   {current_password, new_password}
    POST /operator/profile/email      {current_password, new_email}

Only the operator's own record is ever read or written: the principal comes from the token, never from the body. Both changes
need the current password, so a left-open console cannot be used to take the account over. The wrong current password counts
towards the same lockout as a wrong sign-in password (five in a row lock that email for fifteen minutes). The new email replaces the
old one at once (the old one stops signing in), and a password the operator has set replaces the configured one for good.
"""

from __future__ import annotations

import importlib
import time
from datetime import UTC, datetime
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, ConfigDict, Field
from zid_db import tenant_transaction
from zid_errors import ZidError

from zid_platform.api_auth import Caller, authenticated_caller, request_engine
from zid_platform.modules.operator_access.api.operator import OperatorDep, operator_settings
from zid_platform.modules.operator_access.application import service
from zid_platform.modules.operator_access.application.service import Operator
from zid_platform.modules.operator_access.infrastructure import store
from zid_platform.modules.session.ports import load_session


class _Authn:
    """authentication's ports, imported on first use: an import at module load would close an import-time cycle."""

    def __getattr__(self, name: str) -> Any:
        return getattr(importlib.import_module("zid_platform.modules.authentication.ports"), name)


authn = _Authn()

router = APIRouter(prefix="/operator/profile", tags=["operator-access"])
CallerDep = Annotated[Caller, Depends(authenticated_caller)]

_METHODS = {"operator:password": "Email and password", "operator:google": "Google"}
_INCORRECT = ZidError(
    "OPERATOR_PASSWORD_INCORRECT", "The current password is not correct.", http_status=403
)


class PasswordBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    current_password: str = Field(min_length=1, max_length=256)
    new_password: str = Field(min_length=1, max_length=256)


class EmailBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    current_password: str = Field(min_length=1, max_length=256)
    new_email: str = Field(min_length=3, max_length=254)


def _iso(value: datetime | None) -> str | None:
    return value.astimezone(UTC).isoformat() if value else None


def _deployed(request: Request) -> dict[str, dict[str, str]]:
    logins: dict[str, dict[str, str]] = getattr(request.app.state, "operator_password_logins", {})
    return logins


def _lockout(request: Request) -> Any:
    state = request.app.state
    if getattr(state, "operator_lockout", None) is None:
        state.operator_lockout = authn.operator_login().Lockout()
    return state.operator_lockout


async def _credential(request: Request, op: Operator, *, lock: bool = False) -> Any:
    async with tenant_transaction(request_engine(request), request.state.operator_ctx) as conn:
        found = await authn.operator_login().for_principal(
            conn, op.tenant_id, op.principal_id, _deployed(request), lock=lock
        )
    if found is None:
        raise ZidError(
            "OPERATOR_LOGIN_NOT_FOUND",
            "This account does not sign in with an email and password.",
            http_status=409,
        )
    return found


async def _prove(request: Request, credential: Any, current_password: str) -> None:
    """The current password, with the sign-in lockout. Raises when it is wrong or the email is locked."""
    lockout, now_s = _lockout(request), time.monotonic()
    wait = lockout.locked_for(credential.email, now_s)
    if wait:
        raise ZidError(
            "AUTHENTICATION_LOCKED",
            f"Too many wrong passwords. Try again in {(wait + 59) // 60} minutes.",
            http_status=429,
            retryable=True,
            retry_after_ms=wait * 1000,
            headers={"Retry-After": str(wait)},
        )
    if not await authn.operator_login().check_current(credential, current_password):
        lockout.failed(credential.email, now_s)
        raise _INCORRECT
    lockout.succeeded(credential.email)


@router.get("")
async def my_profile(request: Request, op: OperatorDep, caller: CallerDep) -> dict[str, Any]:
    s = operator_settings(request)
    credential = await _credential(request, op)
    async with tenant_transaction(request_engine(request), request.state.operator_ctx) as conn:
        profile = await store.load_profile(conn, op.principal_id)
        session = await load_session(conn, caller.session_id) if caller.session_id else None
    return {
        "principal_id": op.principal_id,
        "tenant_id": op.tenant_id,
        "email": credential.email,
        "credential_source": credential.source,
        # Continue with Google is on in this cell: it signs in the operator whose sign-in email Google has verified (the email above).
        "google_sign_in": getattr(request.app.state, "operator_google", None) is not None,
        "password_changed_at": _iso(credential.changed_at),
        "status": profile.status if profile else None,
        "roles": sorted(profile.roles) if profile else [],
        "jurisdiction": profile.jurisdiction if profile else None,
        "mode": "direct" if service.direct_mode() else "governed",
        "single_approver": service.single_approver(),
        "environment": s.environment,
        "cell_id": s.cell_id,
        "session": {
            "signed_in_at": _iso(session.auth_time if session else op.auth_time),
            "expires_at": _iso(session.expires_at if session else None),
            "last_seen_at": _iso(session.last_seen_at if session else None),
            "method": _METHODS.get(session.authentication_context if session else "", "Passkey"),
            "assurance_level": session.aal if session else caller.authn.level,
        },
    }


@router.post("/password")
async def change_password(body: PasswordBody, request: Request, op: OperatorDep) -> dict[str, Any]:
    login = authn.operator_login()
    credential = await _credential(request, op)
    await _prove(request, credential, body.current_password)
    login.check_new_password(body.new_password, body.current_password)
    now = datetime.now(UTC)
    async with tenant_transaction(request_engine(request), request.state.operator_ctx) as conn:
        credential = await login.for_principal(
            conn, op.tenant_id, op.principal_id, _deployed(request), lock=True
        )
        await login.change_password(conn, op.tenant_id, credential, body.new_password, now=now)
    return {"changed": True, "password_changed_at": _iso(now)}


@router.post("/email")
async def change_email(body: EmailBody, request: Request, op: OperatorDep) -> dict[str, Any]:
    login = authn.operator_login()
    credential = await _credential(request, op)
    await _prove(request, credential, body.current_password)
    now = datetime.now(UTC)
    async with tenant_transaction(request_engine(request), request.state.operator_ctx) as conn:
        credential = await login.for_principal(
            conn, op.tenant_id, op.principal_id, _deployed(request), lock=True
        )
        email = await login.change_email(
            conn, op.tenant_id, credential, body.new_email, _deployed(request), now=now
        )
    return {"changed": True, "email": email}
