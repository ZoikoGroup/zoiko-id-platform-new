"""The Operator Console login: which email and password an operator signs in with, and how they change them.

Two sources, one rule. The deployment configures a login (ZID_OPERATOR_EMAIL / ZID_OPERATOR_PASSWORD, a JSON map or a mounted file) so a
fresh cell has someone who can sign in. An operator who sets their own email or password on the profile page gets a row in
authn.operator_login, and from then on that row is the login for their principal: the configured email and password no longer work
and a restart does not bring them back. Changing either one needs the current password.
"""

from __future__ import annotations

import asyncio
import re
import uuid
from dataclasses import dataclass
from datetime import datetime
from typing import Literal

from sqlalchemy.ext.asyncio import AsyncConnection
from zid_errors import ZidError
from zid_outbox import emit

from zid_platform.modules.authentication.domain.operator_password import (
    DECOY_HASH,
    MIN_LENGTH,
    hash_password,
    verify_password,
)
from zid_platform.modules.authentication.infrastructure import operator_login_store as store

MAX_PASSWORD = 128
EMAIL_RE = re.compile(r"^[^@\s<>,;:\"\\]{1,64}@[^@\s<>,;:\"\\]+\.[A-Za-z]{2,}$")

Source = Literal["console", "deployment"]
Deployed = dict[
    str, dict[str, str]
]  # email -> {"principal_id", "password_hash"}, from configuration


@dataclass(frozen=True, slots=True)
class OperatorCredential:
    principal_id: str
    email: str
    password_hash: str
    source: (
        Source  # "console": set by the operator themself; "deployment": still the configured login
    )
    changed_at: (
        datetime | None
    )  # when the operator last changed it; None while it is the configured one


def _same(a: str, b: str) -> bool:
    try:
        return uuid.UUID(a) == uuid.UUID(b)
    except ValueError:
        return False


def _configured_for(deployed: Deployed, principal_id: str) -> tuple[str, dict[str, str]] | None:
    for email, entry in deployed.items():
        if _same(entry["principal_id"], principal_id):
            return email, entry
    return None


async def by_email(
    conn: AsyncConnection, tenant_id: str, email: str, deployed: Deployed
) -> OperatorCredential | None:
    """The login for this email, or None. A configured login is ignored once its principal has set their own."""
    email = email.strip().lower()
    own = await store.by_email(conn, tenant_id, email)
    if own is not None:
        return OperatorCredential(
            own.principal_id, own.email, own.password_hash, "console", own.updated_at
        )
    entry = deployed.get(email)
    if (
        entry is None
        or await store.by_principal(conn, tenant_id, entry["principal_id"]) is not None
    ):
        return None
    return OperatorCredential(
        entry["principal_id"], email, entry["password_hash"], "deployment", None
    )


async def for_principal(
    conn: AsyncConnection,
    tenant_id: str,
    principal_id: str,
    deployed: Deployed,
    *,
    lock: bool = False,
) -> OperatorCredential | None:
    own = await store.by_principal(conn, tenant_id, principal_id, lock=lock)
    if own is not None:
        return OperatorCredential(
            own.principal_id, own.email, own.password_hash, "console", own.updated_at
        )
    configured = _configured_for(deployed, principal_id)
    if configured is None:
        return None
    email, entry = configured
    return OperatorCredential(
        entry["principal_id"], email, entry["password_hash"], "deployment", None
    )


def clean_email(value: str) -> str:
    email = value.strip().lower()
    if len(email) > 254 or not EMAIL_RE.match(email):
        raise ZidError(
            "OPERATOR_EMAIL_INVALID",
            "Enter a plain email address, such as name@company.com.",
            http_status=422,
        )
    return email


def check_new_password(password: str, current: str) -> None:
    if len(password) < MIN_LENGTH:
        raise ZidError(
            "OPERATOR_PASSWORD_WEAK",
            f"Use at least {MIN_LENGTH} characters.",
            http_status=422,
        )
    if len(password) > MAX_PASSWORD:
        raise ZidError(
            "OPERATOR_PASSWORD_WEAK", f"Use at most {MAX_PASSWORD} characters.", http_status=422
        )
    if password == current:
        raise ZidError(
            "OPERATOR_PASSWORD_UNCHANGED",
            "The new password must be different from the current one.",
            http_status=422,
        )


async def check_current(credential: OperatorCredential, current_password: str) -> bool:
    return await asyncio.to_thread(verify_password, current_password, credential.password_hash)


async def spend_decoy(current_password: str) -> None:
    await asyncio.to_thread(verify_password, current_password, DECOY_HASH)


async def change_password(
    conn: AsyncConnection,
    tenant_id: str,
    credential: OperatorCredential,
    new_password: str,
    *,
    now: datetime,
) -> None:
    hashed = await asyncio.to_thread(hash_password, new_password)
    await store.save(conn, tenant_id, credential.principal_id, credential.email, hashed, now)
    await _audit(conn, tenant_id, credential.principal_id, "password")


async def change_email(
    conn: AsyncConnection,
    tenant_id: str,
    credential: OperatorCredential,
    new_email: str,
    deployed: Deployed,
    *,
    now: datetime,
) -> str:
    """Moves the login to `new_email`; the old address stops signing in. Returns the cleaned address."""
    email = clean_email(new_email)
    if email == credential.email:
        raise ZidError(
            "OPERATOR_EMAIL_UNCHANGED", "That is already your sign-in email.", http_status=422
        )
    taken = await store.by_email(conn, tenant_id, email)
    configured = deployed.get(email)
    if (taken is not None and not _same(taken.principal_id, credential.principal_id)) or (
        configured is not None and not _same(configured["principal_id"], credential.principal_id)
    ):
        raise ZidError(
            "OPERATOR_EMAIL_TAKEN", "Another operator already uses that email.", http_status=409
        )
    await store.save(conn, tenant_id, credential.principal_id, email, credential.password_hash, now)
    await _audit(conn, tenant_id, credential.principal_id, "email")
    return email


async def _audit(conn: AsyncConnection, tenant_id: str, principal_id: str, what: str) -> None:
    """No email and no password in the event: who changed which credential, and nothing else."""
    await emit(
        conn,
        name="authentication.operator_login.changed",
        tenant_id=tenant_id,
        aggregate_type="operator_login",
        aggregate_id=str(uuid.uuid4()),
        aggregate_version=1,
        data={"principal_id": principal_id, "changed": what},
    )
