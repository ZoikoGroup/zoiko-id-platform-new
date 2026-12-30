"""Where a tenant's email goes (Communication Estate §03 SENSITIVE DATA / PRIVACY).

The platform keeps only a keyed hash of any identifier (`core.principal_identifier`), so it cannot mail a
principal from what it already holds. This module is the one place a deliverable address is kept:

- the address is stored in the evidence vault, encrypted under the person's erasable subject key for a
  principal's own contact, or under the cell data key for an organization role contact (billing, security,
  technical, owner). Erasing the subject therefore makes their address unrecoverable with everything else;
- `platform.email_contact` keeps the vault object id and a keyed hash used to match suppressions;
- reading an address back decrypts it only inside `resolve_*`, at send time.
"""

from __future__ import annotations

import asyncio
import base64
import hmac
import re
import time
from dataclasses import dataclass
from datetime import datetime
from email.utils import parseaddr

from sqlalchemy.ext.asyncio import AsyncConnection
from zid_crypto.handles import handle

from zid_platform.modules.communication.infrastructure import store
from zid_platform.modules.evidence.ports import current_runtime, read_object, store_object

ROLE_PURPOSES = ("OWNER", "BILLING", "SECURITY", "TECHNICAL", "PRIVACY", "INCIDENT")
CONFIRM_DAYS = 7
_ADDRESS = re.compile(
    r"^[^@\s<>,;:\"\\]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9.\-]{0,251}[A-Za-z0-9])?\.[A-Za-z]{2,}$"
)


class ContactError(ValueError):
    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.code = code


@dataclass(frozen=True, slots=True)
class Recipient:
    address: str
    address_hash: str
    display_name: str | None = None
    timezone: str = "UTC"
    locale: str = "en-US"

    def __repr__(self) -> str:  # an address must never reach a log line through a repr
        return f"Recipient(hash={self.address_hash[:12]}...)"


def normalize_address(raw: str) -> str:
    """A plain `local@domain` address, lower-cased; anything that could smuggle a header or a second
    recipient (display names, angle brackets, commas, control characters) is refused."""
    value = raw.strip()
    if len(value) > 254 or any(ord(c) < 33 or ord(c) == 127 for c in value):
        raise ContactError("ADDRESS_INVALID")
    if parseaddr(value)[1] != value or not _ADDRESS.match(value):
        raise ContactError("ADDRESS_INVALID")
    return value.lower()


async def address_hash(address: str) -> str:
    """A keyed hash of the normalized address, the same everywhere, so a bounce or unsubscribe recorded for
    an address applies in every tenant. Without the key the address cannot be recomputed from a guess."""
    rt = current_runtime()
    return await asyncio.to_thread(
        handle, rt.mac_key, "email-global", "email-address", normalize_address(address)
    )


def mask(address: str) -> str:
    """`j***@example.com`: enough for an administrator to recognise a contact, not to harvest it."""
    local, _, domain = address.partition("@")
    return f"{local[:1]}***@{domain}"


async def _store(conn: AsyncConnection, tenant_id: str, address: str, subject: str | None) -> str:
    object_id, _ = await store_object(
        conn,
        tenant_id,
        content=address.encode("utf-8"),
        object_type="communication_contact",
        classification="D3",
        retention_class="contact",
        subject_principal_id=subject,
    )
    return object_id


async def set_principal_contact(
    conn: AsyncConnection, tenant_id: str, principal_id: str, address: str, *, actor: str | None
) -> str:
    """The address a principal's own notices go to. Replaces the previous one."""
    normalized = normalize_address(address)
    h = await address_hash(normalized)
    object_id = await _store(conn, tenant_id, normalized, principal_id)
    await store.supersede_principal_contact(conn, tenant_id, principal_id)
    return await store.insert_contact(
        conn,
        tenant_id=tenant_id,
        purpose="PRINCIPAL",
        principal_id=principal_id,
        address_hash=h,
        vault_object_id=object_id,
        created_by=actor,
    )


async def add_role_contact(
    conn: AsyncConnection,
    tenant_id: str,
    purpose: str,
    address: str,
    *,
    actor: str | None,
    pending: bool = False,
) -> str:
    """Add a role contact. `pending` waits for the address's owner to confirm it from that inbox before any notice is sent to it."""
    if purpose not in ROLE_PURPOSES:
        raise ContactError("PURPOSE_INVALID")
    normalized = normalize_address(address)
    h = await address_hash(normalized)
    for existing in await store.contacts_for(conn, tenant_id, purpose=purpose):
        if existing["address_hash"] == h:
            return str(existing["contact_id"])  # already there: idempotent
    object_id = await _store(conn, tenant_id, normalized, None)
    return await store.insert_contact(
        conn,
        tenant_id=tenant_id,
        purpose=purpose,
        principal_id=None,
        address_hash=h,
        vault_object_id=object_id,
        created_by=actor,
        confirmed=not pending,
    )


async def _recipients(
    conn: AsyncConnection, tenant_id: str, rows: list[dict[str, object]]
) -> list[Recipient]:
    out: list[Recipient] = []
    for row in rows:
        address = (await read_object(conn, tenant_id, str(row["vault_object_id"]))).decode("utf-8")
        out.append(Recipient(address=address, address_hash=str(row["address_hash"])))
    return out


async def resolve_principal(
    conn: AsyncConnection, tenant_id: str, principal_id: str
) -> list[Recipient]:
    return await _recipients(
        conn,
        tenant_id,
        await store.contacts_for(conn, tenant_id, purpose="PRINCIPAL", principal_id=principal_id),
    )


async def principals_for_address(conn: AsyncConnection, tenant_id: str, address: str) -> list[str]:
    """Who this address belongs to in the tenant, as their own confirmed security contact. An address that is not a plain address belongs to nobody."""
    try:
        h = await address_hash(address)
    except ContactError:
        return []
    return await store.principals_with_address(conn, tenant_id, h)


async def principal_address_masked(
    conn: AsyncConnection, tenant_id: str, principal_id: str
) -> str | None:
    """`j***@example.com` for the principal's own confirmed contact, or None when they have none."""
    found = await resolve_principal(conn, tenant_id, principal_id)
    return mask(found[0].address) if found else None


async def principal_address(conn: AsyncConnection, tenant_id: str, principal_id: str) -> str | None:
    """The principal's own security address in full, or None. For showing it back to that person, and for an app they allowed to see it (CR-214
    `email` claim). It is not proof of the address: an invitation can set it."""
    found = await resolve_principal(conn, tenant_id, principal_id)
    return found[0].address if found else None


async def resolve_role(conn: AsyncConnection, tenant_id: str, purpose: str) -> list[Recipient]:
    """The confirmed contacts for a purpose: an address nobody has confirmed yet is never mailed a notice."""
    return await _recipients(
        conn,
        tenant_id,
        await store.contacts_for(conn, tenant_id, purpose=purpose, confirmed_only=True),
    )


async def _role_rows(
    conn: AsyncConnection, tenant_id: str
) -> list[tuple[str, dict[str, object], str]]:
    """Every current role contact as (purpose, row, masked address)."""
    out = []
    for purpose in ROLE_PURPOSES:
        for row in await store.contacts_for(conn, tenant_id, purpose=purpose):
            address = (await read_object(conn, tenant_id, str(row["vault_object_id"]))).decode(
                "utf-8"
            )
            out.append((purpose, row, mask(address)))
    return out


async def list_with_activity(conn: AsyncConnection, tenant_id: str) -> list[dict[str, object]]:
    """Role contacts for the administrators' screen, addresses masked, with when each was last emailed and whether it is suppressed."""
    rows = await _role_rows(conn, tenant_id)
    activity = await store.contact_activity(
        conn, tenant_id, [str(r["address_hash"]) for _, r, _ in rows]
    )
    out: list[dict[str, object]] = []
    for purpose, row, masked in rows:
        a = activity.get(str(row["address_hash"]), {})
        at = a.get("last_sent_at")
        out.append(
            {
                "contact_id": str(row["contact_id"]),
                "purpose": purpose,
                "address": masked,
                "added_at": created.isoformat()
                if isinstance(created := row.get("created_at"), datetime)
                else None,
                "confirmed": bool(row.get("confirmed_at")),
                "last_status": a.get("last_status"),
                "last_sent_at": at.isoformat() if at else None,
                "suppressed": bool(a.get("suppressed")),
            }
        )
    return out


async def list_masked(conn: AsyncConnection, tenant_id: str) -> list[dict[str, str]]:
    """Role contacts for the administrators' screen, addresses masked."""
    return [
        {"contact_id": str(row["contact_id"]), "purpose": purpose, "address": masked}
        for purpose, row, masked in await _role_rows(conn, tenant_id)
    ]


async def history(
    conn: AsyncConnection, tenant_id: str, limit: int = 50
) -> list[dict[str, object]]:
    """The newest messages sent to the organization's contacts: which notice, to which purpose and (masked) address, and how it went."""
    rows = await _role_rows(conn, tenant_id)
    who = {str(r["address_hash"]): (p, m) for p, r, m in rows}
    msgs = await store.recent_messages(conn, tenant_id, list(who), limit)
    return [
        {
            "template_id": m["template_id"],
            "event_type": m["event_type"],
            "status": m["status"],
            "reason": m["reason"],
            "at": m["created_at"].isoformat(),
            "purpose": who[str(m["recipient_hash"])][0],
            "address": who[str(m["recipient_hash"])][1],
        }
        for m in msgs
    ]


async def address_of(
    conn: AsyncConnection, tenant_id: str, contact_id: str
) -> tuple[str, str, bool] | None:
    """(address, purpose, confirmed) for one current role contact. The address is decrypted here, for a send, and goes nowhere else."""
    row = await store.contact_by_id(conn, tenant_id, contact_id)
    if row is None:
        return None
    address = (await read_object(conn, tenant_id, str(row["vault_object_id"]))).decode("utf-8")
    return address, str(row["purpose"]), bool(row["confirmed_at"])


# ----------------------------------------------------------------------------- confirming an organization contact


def _confirm_sig(tenant_id: str, contact_id: str, expires: int) -> str:
    mac = current_runtime().mac_key.mac(
        f"contact-confirm-v1|{tenant_id}|{contact_id}|{expires}".encode()
    )
    return base64.urlsafe_b64encode(mac).rstrip(b"=").decode()


def confirm_token(tenant_id: str, contact_id: str, *, now: float | None = None) -> tuple[str, int]:
    """A link secret for one contact: tenant, contact, expiry and a keyed signature, so it can be neither forged nor aimed at another contact. Returns (token, expiry)."""
    expires = int((now if now is not None else time.time()) + CONFIRM_DAYS * 86400)
    return (
        f"{tenant_id}_{contact_id}_{expires}_{_confirm_sig(tenant_id, contact_id, expires)}",
        expires,
    )


def read_confirm_token(token: str, *, now: float | None = None) -> tuple[str, str] | None:
    """(tenant_id, contact_id) when the token is genuine and not expired, else None."""
    parts = token.split("_", 3)
    if len(parts) != 4 or not parts[2].isdigit():
        return None
    tenant_id, contact_id, expires, sig = parts[0], parts[1], int(parts[2]), parts[3]
    if expires < (now if now is not None else time.time()):
        return None
    if not hmac.compare_digest(_confirm_sig(tenant_id, contact_id, expires), sig):
        return None
    return tenant_id, contact_id
