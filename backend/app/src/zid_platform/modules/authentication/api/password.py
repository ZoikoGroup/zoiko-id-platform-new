"""The password fallback sign-in API (ZID-AUTH-001 §15, §28): for a person who has lost their passkey.

    POST   /authn/password/login    {client_id, email, password} -> identity session (AAL-Z1, amr pwd) + __Host- cookie
    POST   /authn/invitation/lookup    {client_id, ticket} -> {email} for an emailed invitation link, else {email: null}
    POST   /authn/invitation/password  {client_id, ticket, password}: the invitee's first password, and a session (AAL-Z1)
    GET    /authn/password          the caller's password state (access token)
    PUT    /authn/password          {password}: set or change it. Needs a confirmed security email and a fresh step-up
    DELETE /authn/password          remove it. Needs a fresh step-up

The sign-in email is the person's own confirmed security contact (PUT /v1/account/contact, then the single-use link), never a free-typed one.
Every failed sign-in answers the same 401, whatever the reason (no account enumeration). The tenant comes from the OAuth client, never a header.
"""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Request, Response
from pydantic import BaseModel, ConfigDict, Field
from zid_db import tenant_transaction
from zid_errors import ZidError

from zid_platform.api_auth import Caller, authenticated_caller, request_engine
from zid_platform.modules.authentication.api.step_up import require_step_up
from zid_platform.modules.authentication.api.webauthn import (
    ClientRef,
    _check_origin,
    _ctx,
    _error,
    _set_cookie,
    _settings,
    _tenant,
)
from zid_platform.modules.authentication.application import password as service
from zid_platform.modules.authentication.application.password import ContactDirectory
from zid_platform.modules.authentication.domain.authenticator import AuthnError

router = APIRouter(tags=["authentication"])
CallerDep = Annotated[Caller, Depends(authenticated_caller)]

STEP_UP_ACTION = "enroll-remove-replace-passkey-mfa-or-recovery-factor"
RESOURCE = "password-credential"


class PasswordLoginIn(ClientRef):
    email: str = Field(min_length=3, max_length=254)
    password: str = Field(min_length=1, max_length=1024)


class InvitationIn(ClientRef):
    ticket: str = Field(min_length=8, max_length=512)


class InvitationPasswordIn(InvitationIn):
    password: str = Field(min_length=1, max_length=1024)


class PasswordIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    password: str = Field(min_length=1, max_length=1024)


def _contacts(request: Request) -> ContactDirectory:
    """The contact directory the application wired in at start-up (communication owns the contacts)."""
    directory: ContactDirectory = request.app.state.contact_directory
    return directory


def _password_error(e: AuthnError) -> ZidError:
    if e.code in ("PASSWORD_TOO_SHORT", "PASSWORD_TOO_LONG"):
        return ZidError(
            e.code,
            "The password must be 12 to 128 characters.",
            http_status=422,
        )
    return _error(e)


@router.post("/authn/password/login")
async def password_login(
    body: PasswordLoginIn, request: Request, response: Response
) -> dict[str, Any]:
    settings = _settings(request)
    _check_origin(request, settings)
    tenant = await _tenant(request, body.client_id)
    now = datetime.now(UTC)
    async with tenant_transaction(request_engine(request), _ctx().with_identity(tenant, None)) as c:
        done = await service.login(
            c,
            settings,
            tenant_id=tenant,
            email=body.email,
            password=body.password,
            now=now,
            contacts=_contacts(request),
        )
    if (
        done is None
    ):  # the attempt is already counted and recorded (the transaction above committed)
        raise ZidError("AUTHENTICATION_FAILED", "Authentication failed.", http_status=401)
    _set_cookie(response, done.handle, done.session, request, body.client_id)
    return _session_view(done)


def _session_view(done: service.PasswordLogin) -> dict[str, Any]:
    s = done.session
    return {
        "session_id": s.session_id,
        "principal_id": s.principal_id,
        "aal": s.aal,
        "amr": list(done.amr),
        "auth_time": s.auth_time.isoformat(),
        "expires_at": s.expires_at.isoformat(),
    }


@router.post("/authn/invitation/lookup")
async def invitation_lookup(body: InvitationIn, request: Request) -> dict[str, Any]:
    """Whether this invitation link can create a password, and for which address. `email` is null when it cannot (a passkey link)."""
    _check_origin(request, _settings(request))
    tenant = await _tenant(request, body.client_id)
    async with tenant_transaction(request_engine(request), _ctx().with_identity(tenant, None)) as c:
        email = await service.invitation_address(
            c, tenant, body.ticket, now=datetime.now(UTC), contacts=_contacts(request)
        )
    return {"email": email}


@router.post("/authn/invitation/password")
async def invitation_password(
    body: InvitationPasswordIn, request: Request, response: Response
) -> dict[str, Any]:
    """The invitee creates their password from the emailed link and is signed in."""
    settings = _settings(request)
    _check_origin(request, settings)
    tenant = await _tenant(request, body.client_id)
    try:
        async with tenant_transaction(
            request_engine(request), _ctx().with_identity(tenant, None)
        ) as c:
            done = await service.create_from_invitation(
                c,
                settings,
                tenant_id=tenant,
                ticket=body.ticket,
                password=body.password,
                now=datetime.now(UTC),
                contacts=_contacts(request),
            )
    except AuthnError as e:
        if e.code == "EMAIL_IN_USE":
            raise ZidError(
                e.code,
                "This email address already has a password here. Sign in with it instead.",
                http_status=409,
            ) from e
        raise _password_error(e) from e
    _set_cookie(response, done.handle, done.session, request, body.client_id)
    return _session_view(done)


@router.get("/authn/password")
async def password_status(request: Request, caller: CallerDep) -> dict[str, Any]:
    async with tenant_transaction(request_engine(request), caller.ctx) as c:
        return await service.status(
            c, caller.ctx.tenant_id or "", caller.ctx.principal_id or "", _contacts(request)
        )


@router.put("/authn/password", status_code=204)
async def set_password(body: PasswordIn, request: Request, caller: CallerDep) -> Response:
    async with tenant_transaction(request_engine(request), caller.ctx) as c:
        await require_step_up(
            request,
            c,
            caller,
            action=STEP_UP_ACTION,
            resource=RESOURCE,
            change={"operation": "SET_PASSWORD"},
        )
        try:
            await service.set_password(
                c,
                caller.ctx.tenant_id or "",
                caller.ctx.principal_id or "",
                body.password,
                now=datetime.now(UTC),
                contacts=_contacts(request),
            )
        except AuthnError as e:
            raise _password_error(e) from e
    return Response(status_code=204)


@router.delete("/authn/password", status_code=204)
async def remove_password(request: Request, caller: CallerDep) -> Response:
    async with tenant_transaction(request_engine(request), caller.ctx) as c:
        await require_step_up(
            request,
            c,
            caller,
            action=STEP_UP_ACTION,
            resource=RESOURCE,
            change={"operation": "REMOVE_PASSWORD"},
        )
        try:
            await service.remove_password(
                c,
                caller.ctx.tenant_id or "",
                caller.ctx.principal_id or "",
                now=datetime.now(UTC),
            )
        except AuthnError as e:
            raise _password_error(e) from e
    return Response(status_code=204)
