"""The password fallback sign-in (ZID-AUTH-001 §15, §28): sign in with the confirmed security email and a password, set one, remove one.

The sign-in email is never stored here. It is the person's own confirmed security contact (communication module), which only exists after they
opened the single-use link sent to that address, so a password can never be attached to an address its holder does not control.

A password session is AAL-Z1 with amr `pwd`: everything that needs more (security settings, approvals) still asks for a passkey step-up.
Every way a sign-in can fail looks the same to the caller, and a miss costs as much time as a wrong password (a decoy hash is checked).
"""

from __future__ import annotations

import asyncio
import uuid
from dataclasses import dataclass
from datetime import datetime
from typing import Any, Protocol

from sqlalchemy.ext.asyncio import AsyncConnection
from zid_outbox import emit

from zid_platform.modules.authentication.application.webauthn import (
    WebAuthnSettings,
    _bill_authentication,
    _principal_active,
    record_failure,
)
from zid_platform.modules.authentication.domain import password as pw
from zid_platform.modules.authentication.domain.authenticator import AuthnError
from zid_platform.modules.authentication.infrastructure import authenticator_store as tickets
from zid_platform.modules.authentication.infrastructure import password_store as store
from zid_platform.modules.authentication.infrastructure.authenticator_store import Ticket
from zid_platform.modules.configuration.ports import session_expiry
from zid_platform.modules.principal.ports import load_principal
from zid_platform.modules.session.ports import (
    Session,
    SessionStatus,
    create_session,
    issue_handle,
)

FAILED = "PASSWORD_AUTHENTICATION_FAILED"


class ContactDirectory(Protocol):
    """Who an email address belongs to, and the masked address of a person: the communication module owns the contacts, so the application wires it in at start-up
    (app.state.contact_directory) instead of this module importing it, which would tie authentication into a dependency cycle with communication."""

    async def principals_for_address(
        self, conn: AsyncConnection, tenant_id: str, address: str
    ) -> list[str]: ...

    async def principal_address_masked(
        self, conn: AsyncConnection, tenant_id: str, principal_id: str
    ) -> str | None: ...

    async def principal_address(
        self, conn: AsyncConnection, tenant_id: str, principal_id: str
    ) -> str | None: ...

    async def address_hash(self, address: str) -> str: ...


@dataclass(frozen=True, slots=True)
class PasswordLogin:
    session: Session
    handle: str
    amr: tuple[str, ...]


async def _verify(password: str, stored: str) -> bool:
    return await asyncio.to_thread(pw.verify_password, password, stored)


async def _decoy(password: str) -> None:
    """Spend the time a real check would, so an unknown email, a locked one and a wrong password cannot be told apart by how long they take."""
    if pw.shaped_for_check(password):
        await _verify(password, pw.DECOY_HASH)
    else:
        await _verify("x", pw.DECOY_HASH)


async def login(
    conn: AsyncConnection,
    settings: WebAuthnSettings,
    *,
    tenant_id: str,
    email: str,
    password: str,
    now: datetime,
    contacts: ContactDirectory,
) -> PasswordLogin | None:
    """The new session, or None for any failure. The caller commits the transaction either way, so a failed attempt is counted and recorded."""
    owners = await contacts.principals_for_address(conn, tenant_id, email)
    if (
        len(owners) > 1
    ):  # e.g. invited again after a removal: only someone holding a password can mean to sign in
        owners = [p for p in owners if await _has_password(conn, tenant_id, p)]
    if (
        len(owners) != 1
    ):  # unknown address, or one shared by several people: nobody can sign in with it
        await _decoy(password)
        await record_failure(conn, tenant_id=tenant_id, code=FAILED, ceremony="password", now=now)
        return None
    principal_id = owners[0]
    cred = await store.get(conn, tenant_id, principal_id, lock=True)
    if cred is None or cred.password_hash is None or not pw.valid_hash(cred.password_hash):
        await _decoy(password)
        await record_failure(conn, tenant_id=tenant_id, code=FAILED, ceremony="password", now=now)
        return None
    locked = pw.is_locked(cred.locked_until, now)
    ok = pw.shaped_for_check(password) and await _verify(password, cred.password_hash)
    if locked or not ok:
        if (
            not locked
        ):  # attempts made while locked are neither counted nor allowed to extend the lock
            failed, until = pw.after_failure(cred.failed_attempts, cred.locked_until, now)
            await store.set_attempts(conn, tenant_id, principal_id, failed, until, now)
        await record_failure(conn, tenant_id=tenant_id, code=FAILED, ceremony="password", now=now)
        return None
    try:
        await _principal_active(conn, principal_id)
    except AuthnError:
        await record_failure(conn, tenant_id=tenant_id, code=FAILED, ceremony="password", now=now)
        return None
    await store.set_attempts(conn, tenant_id, principal_id, 0, None, now)
    return await _open_session(conn, settings, tenant_id, principal_id, now)


async def _open_session(
    conn: AsyncConnection,
    settings: WebAuthnSettings,
    tenant_id: str,
    principal_id: str,
    now: datetime,
) -> PasswordLogin:
    principal, _ = await load_principal(conn, principal_id)
    session = Session(
        session_id=str(uuid.uuid4()),
        tenant_id=tenant_id,
        principal_id=principal_id,
        auth_time=now,
        authentication_context=pw.AUTHENTICATION_CONTEXT,
        aal=pw.PASSWORD_AAL,
        observed_security_revision=principal.security_revision,
        risk_class=1,
        status=SessionStatus.ACTIVE,
        expires_at=await session_expiry(conn, now, settings.session_policy.absolute_ttl),
        last_seen_at=now,
    )
    await create_session(conn, session)
    await _bill_authentication(conn, tenant_id, session.session_id, principal_id, now)
    await emit(
        conn,
        name="authentication.succeeded",
        tenant_id=tenant_id,
        aggregate_type="authentication",
        aggregate_id=session.session_id,
        aggregate_version=1,
        data={
            "principal_id": principal_id,
            "session_id": session.session_id,
            "method": "password",
            "amr": list(pw.PASSWORD_AMR),
            "aal": pw.PASSWORD_AAL,
            "step_up": False,
        },
    )
    return PasswordLogin(session, await issue_handle(conn, session.session_id), pw.PASSWORD_AMR)


async def _has_password(conn: AsyncConnection, tenant_id: str, principal_id: str) -> bool:
    cred = await store.get(conn, tenant_id, principal_id)
    return cred is not None and cred.password_hash is not None


async def _invited(
    conn: AsyncConnection,
    tenant_id: str,
    ticket: str,
    now: datetime,
    contacts: ContactDirectory,
) -> tuple[Ticket, str] | None:
    """The emailed ticket and the address it went to, when it can still create this person's first password. None for every other case
    (unknown, used, expired, shown on screen only, already enrolled), so the answer says nothing about which."""
    live = await tickets.peek_ticket(conn, ticket, now)
    if live is None or live.purpose != "BOOTSTRAP":
        return None
    sent_to = await tickets.emailed_address_hash(conn, live.ticket_hash)
    if sent_to is None:
        return None
    try:
        await _principal_active(conn, live.principal_id)
    except AuthnError:
        return None
    if await tickets.for_principal(conn, live.principal_id) or await _has_password(
        conn, tenant_id, live.principal_id
    ):
        return None
    address = await contacts.principal_address(conn, tenant_id, live.principal_id)
    if address is None or await contacts.address_hash(address) != sent_to:
        return None
    return live, address


async def invitation_address(
    conn: AsyncConnection,
    tenant_id: str,
    ticket: str,
    *,
    now: datetime,
    contacts: ContactDirectory,
) -> str | None:
    """The address to show on the create-password page: whoever holds the emailed link has read that inbox."""
    found = await _invited(conn, tenant_id, ticket, now, contacts)
    return found[1] if found else None


async def create_from_invitation(
    conn: AsyncConnection,
    settings: WebAuthnSettings,
    *,
    tenant_id: str,
    ticket: str,
    password: str,
    now: datetime,
    contacts: ContactDirectory,
) -> PasswordLogin:
    """The invitee's first password, from the link emailed to them. Spends the ticket and signs them in (AAL-Z1)."""
    found = await _invited(conn, tenant_id, ticket, now, contacts)
    if found is None:
        raise AuthnError("ENROLLMENT_TICKET_INVALID")
    live, address = found
    for other in await contacts.principals_for_address(conn, tenant_id, address):
        if other != live.principal_id and await _has_password(conn, tenant_id, other):
            raise AuthnError("EMAIL_IN_USE")  # two passwords for one address would sign nobody in
    pw.check_new_password(password)
    hashed = await asyncio.to_thread(pw.hash_new_password, password)
    if await tickets.spend_ticket(conn, live.ticket_hash, now) is None:
        raise AuthnError("ENROLLMENT_TICKET_INVALID")
    await store.set_hash(conn, tenant_id, live.principal_id, hashed, now)
    await _audit(conn, tenant_id, live.principal_id, "authentication.password.set")
    return await _open_session(conn, settings, tenant_id, live.principal_id, now)


async def status(
    conn: AsyncConnection, tenant_id: str, principal_id: str, contacts: ContactDirectory
) -> dict[str, Any]:
    cred = await store.get(conn, tenant_id, principal_id)
    masked = await contacts.principal_address_masked(conn, tenant_id, principal_id)
    return {
        "has_password": cred is not None and cred.password_hash is not None,
        # the signed-in person's own address, shown back to them on their account page; the password is never returned (only whether one is set)
        "email": await contacts.principal_address(conn, tenant_id, principal_id)
        if masked is not None
        else None,
        "email_masked": masked,
        "email_verified": masked is not None,
        "pending_email_masked": None,
    }


async def set_password(
    conn: AsyncConnection,
    tenant_id: str,
    principal_id: str,
    password: str,
    *,
    now: datetime,
    contacts: ContactDirectory,
) -> None:
    """Needs a confirmed security email: a password with no address to sign in with would be a way in that nobody can use or audit."""
    if await contacts.principal_address_masked(conn, tenant_id, principal_id) is None:
        raise AuthnError("EMAIL_NOT_VERIFIED", "confirm your email address first")
    pw.check_new_password(password)
    hashed = await asyncio.to_thread(pw.hash_new_password, password)
    await store.set_hash(conn, tenant_id, principal_id, hashed, now)
    await _audit(conn, tenant_id, principal_id, "authentication.password.set")


async def remove_password(
    conn: AsyncConnection, tenant_id: str, principal_id: str, *, now: datetime
) -> None:
    if not await store.clear(conn, tenant_id, principal_id, now):
        raise AuthnError("PASSWORD_NOT_FOUND")
    await _audit(conn, tenant_id, principal_id, "authentication.password.removed")


async def _audit(conn: AsyncConnection, tenant_id: str, principal_id: str, event: str) -> None:
    await emit(
        conn,
        name=event,
        tenant_id=tenant_id,
        aggregate_type="password_credential",
        aggregate_id=str(uuid.uuid4()),
        aggregate_version=1,
        data={"principal_id": principal_id},
    )
