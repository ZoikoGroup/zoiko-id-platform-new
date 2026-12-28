"""Approval rights: the Owner lets a member approve bills, purchases or payments up to a limit (CR-195).

Giving is an ordinary authority grant issued as a child of the giver's own grant, so the authority module's attenuation checks run unchanged and nothing the giver does not hold can
be given. Every give and every take-back writes an audit record that names the people and the limit, never a bill. See domain/approval_rights.py for what may be given.
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from typing import Any

from sqlalchemy.ext.asyncio import AsyncConnection
from zid_context import uuid7
from zid_outbox import emit, next_version

from zid_platform.modules.authority.ports import (
    ANY,
    ContinuityMode,
    Grant,
    GrantStatus,
    GrantType,
    ValueLimit,
    Window,
    issue_grant,
    list_grants,
    load_grant,
    load_grants_for_grantee,
    record_grant_issuance,
    revoke_grant,
)
from zid_platform.modules.evidence.ports import AuditFacts, EvidenceClass, record_audit
from zid_platform.modules.tenant.domain.approval_rights import (
    ApprovalRightsError,
    Cover,
    check_request,
    is_approval_rights,
    kinds_of,
    limit_problem,
)
from zid_platform.modules.tenant.domain.lifecycle import RoleStatus
from zid_platform.modules.tenant.infrastructure import tenant_store as store

_ONE_SECOND = timedelta(seconds=1)


def _actions(g: Grant) -> frozenset[str] | None:
    held = g.authority.actions
    return None if held is ANY else frozenset(held)  # type: ignore[arg-type]


def _live(g: Grant, now: datetime) -> bool:
    w = g.authority.window
    return g.status is GrantStatus.ACTIVE and (w.valid_to is None or w.valid_to > now)


async def _audit(
    conn: AsyncConnection,
    tenant_id: str,
    actor_id: str,
    *,
    event: str,
    action: str,
    target: str,
    outcome: str,
    reason: str | None,
    details: dict[str, str],
    now: datetime,
) -> None:
    await record_audit(
        conn,
        tenant_id,
        AuditFacts(
            event_type=event,
            actor_type="HUMAN",
            action=action,
            target_type="approval_rights",
            target_ref=target[:128],
            outcome=outcome,
            evidence_class=EvidenceClass.E3,
            occurred_at=now,
            actor_principal_id=actor_id,
            reason_code=reason,
            source_service="tenant",
            source_event_id=str(uuid7()),
            details=details,
        ),
    )


def view(g: Grant) -> dict[str, Any]:
    a = g.authority
    held = _actions(g) or frozenset()
    return {
        "authority_grant_id": g.grant_id,
        "grantee_principal_id": g.grantee_principal_id,
        "granted_by": g.grantor_principal_id,
        "kinds": kinds_of(held),
        "limit": {"amount": str(a.value.amount), "currency": a.value.currency} if a.value else None,
        "valid_from": a.window.valid_from.isoformat() if a.window.valid_from else None,
        "valid_to": a.window.valid_to.isoformat() if a.window.valid_to else None,
        "status": g.status.value,
        "issued_at": g.issued_at.isoformat(),
    }


async def _parent(
    conn: AsyncConnection, actor_id: str, actions: tuple[str, ...], now: datetime
) -> Grant:
    """The giver's own grant to hand from: active, allowed to be handed on one level, and holding every action being given. The newest one wins."""
    wanted = set(actions)
    eligible = []
    for g in await load_grants_for_grantee(conn, actor_id):
        held = _actions(g)
        if (
            _live(g, now)
            and g.delegation_allowed
            and g.max_delegation_depth >= 1
            and g.authority.window.valid_to is not None
            and (held is None or wanted <= held)
        ):
            eligible.append(g)
    if not eligible:
        raise ApprovalRightsError(
            "APPROVAL_NO_AUTHORITY_TO_GIVE",
            "You do not hold approval authority that you are allowed to hand on.",
        )
    return max(eligible, key=lambda g: g.issued_at)


async def give(
    conn: AsyncConnection,
    tenant_id: str,
    actor_id: str,
    *,
    grantee_principal_id: str,
    kinds: list[str],
    amount: str,
    currency: str,
    days: int | None,
    catalog: Mapping[str, Mapping[str, Any]],
    now: datetime | None = None,
) -> dict[str, Any]:
    """Give a member approval rights, replacing any this giver gave them before. Raises ApprovalRightsError (and audits it) when it may not be given."""
    now = now or datetime.now(UTC)
    live = await store.roles(conn)
    members = {a.principal_id for a in live if a.status is RoleStatus.ACTIVE}
    owners = {
        a.principal_id
        for a in live
        if a.status is RoleStatus.ACTIVE and a.role.value in ("OWNER", "ADMIN")
    }
    try:
        chosen = check_request(
            actor_person=await store.person_of(conn, actor_id),
            grantee_person=await store.person_of(conn, grantee_principal_id),
            grantee_is_member=grantee_principal_id in members,
            grantee_is_owner=grantee_principal_id in owners,
            kinds=kinds,
            amount=amount,
            currency=currency,
            days=days,
        )
        if actor_id not in owners:
            raise ApprovalRightsError("APPROVAL_OWNER_ONLY", "Only an Owner gives approval rights.")
        missing = [a for a in chosen.actions if a not in catalog]
        if missing:
            raise ApprovalRightsError(
                "APPROVAL_ACTION_UNKNOWN", "That approval is not available in this cell."
            )
        parent = await _parent(conn, actor_id, chosen.actions, now)
    except ApprovalRightsError as e:
        await _audit(
            conn, tenant_id, actor_id, event="tenant.approval_rights.granted", action="grant",
            target=grantee_principal_id, outcome="DENIED", reason=e.code, details={"kinds": ",".join(kinds)[:80]}, now=now,
        )  # fmt: skip
        raise
    valid_to = now + timedelta(days=chosen.days)
    if parent.authority.window.valid_to is not None:
        valid_to = min(valid_to, parent.authority.window.valid_to)
    child = Grant(
        str(uuid7()),
        tenant_id,
        GrantType.ROLE_ISSUED,
        actor_id,
        grantee_principal_id,
        parent.represented_principal_id,
        replace(  # everything else the giver's grant limits stays limited
            parent.authority,
            actions=frozenset(chosen.actions),
            value=ValueLimit(chosen.amount, chosen.currency),
            window=Window(now - _ONE_SECOND, valid_to),
        ),
        ContinuityMode.PERSON_BOUND,  # it ends with the person
        GrantStatus.ACTIVE,
        now,
        parent_grant_id=parent.grant_id,
    )
    issued = await issue_grant(conn, child, risk_level=3, now=now)
    await record_grant_issuance(
        conn, issued, actor_principal_id=actor_id, actor_type="HUMAN", risk_level=3, now=now
    )
    replaced = 0
    for old in await list_grants(
        conn, status=GrantStatus.ACTIVE, grantee_principal_id=grantee_principal_id, limit=200
    ):
        if (
            old.grant_id != issued.grant_id
            and old.grantor_principal_id == actor_id
            and _is_rights(old)
        ):
            await revoke_grant(conn, old.grant_id)
            replaced += 1
    await _audit(
        conn, tenant_id, actor_id, event="tenant.approval_rights.granted", action="grant", target=grantee_principal_id, outcome="SUCCESS", reason=None,
        details={
            "grant": issued.grant_id, "kinds": ",".join(kinds_of(chosen.actions)), "limit": f"{chosen.amount} {chosen.currency}",
            "until": valid_to.date().isoformat(), "replaced": str(replaced),
        }, now=now,
    )  # fmt: skip
    await _event(
        conn, tenant_id, "tenant.approval_rights.granted", issued.grant_id,
        {
            "grantee_principal_id": grantee_principal_id, "kinds": ",".join(kinds_of(chosen.actions)),
            "amount": str(chosen.amount), "currency": chosen.currency, "until": valid_to.date().isoformat(),
        },
    )  # fmt: skip
    return view(issued)


async def _event(
    conn: AsyncConnection, tenant_id: str, name: str, grant_id: str, data: dict[str, str]
) -> None:
    """The member hears of it by email: the event carries who, which kinds, the limit and the end date, never a bill."""
    await emit(
        conn,
        name=name,
        tenant_id=tenant_id,
        aggregate_type="approval_rights",
        aggregate_id=grant_id,
        aggregate_version=await next_version(conn, "approval_rights", grant_id),
        data=data,
    )


def _is_rights(g: Grant) -> bool:
    return is_approval_rights(_actions(g), has_parent=g.parent_grant_id is not None)


async def list_rights(
    conn: AsyncConnection, *, now: datetime | None = None
) -> list[dict[str, Any]]:
    """Every approval right in force in the company, newest first."""
    now = now or datetime.now(UTC)
    return [
        view(g)
        for g in await list_grants(conn, status=GrantStatus.ACTIVE, limit=500)
        if _is_rights(g) and _live(g, now)
    ]


async def take_back(
    conn: AsyncConnection,
    tenant_id: str,
    actor_id: str,
    grant_id: str,
    *,
    now: datetime | None = None,
) -> dict[str, Any]:
    """End one approval right at once. Only a grant made through this feature can be ended here."""
    now = now or datetime.now(UTC)
    g = await load_grant(conn, grant_id)
    if g is None or not _is_rights(g):
        raise ApprovalRightsError("APPROVAL_RIGHT_NOT_FOUND", "No approval right with that number.")
    roles = await store.roles(conn, principal_id=actor_id)
    if g.grantor_principal_id != actor_id and not any(
        a.role.value in ("OWNER", "ADMIN") and a.status is RoleStatus.ACTIVE for a in roles
    ):
        raise ApprovalRightsError(
            "APPROVAL_OWNER_ONLY", "Only an Owner, or whoever gave it, takes approval rights back."
        )
    if g.status is GrantStatus.ACTIVE:
        await revoke_grant(conn, grant_id)
    await _audit(
        conn, tenant_id, actor_id, event="tenant.approval_rights.taken_back", action="revoke", target=g.grantee_principal_id, outcome="SUCCESS", reason=None,
        details={"grant": grant_id, "kinds": ",".join(kinds_of(_actions(g) or ()))}, now=now,
    )  # fmt: skip
    if g.status is GrantStatus.ACTIVE:  # nothing to tell when it had already ended
        await _event(
            conn, tenant_id, "tenant.approval_rights.taken_back", grant_id,
            {"grantee_principal_id": g.grantee_principal_id, "kinds": ",".join(kinds_of(_actions(g) or ()))},
        )  # fmt: skip
    return {"authority_grant_id": grant_id, "status": GrantStatus.REVOKED.value}


async def covered_actions(
    conn: AsyncConnection, person: str, now: datetime | None = None
) -> frozenset[str] | None:
    """Every action the person's live grants cover; None when one of them covers every action."""
    now = now or datetime.now(UTC)
    held: set[str] = set()
    for g in await load_grants_for_grantee(conn, person):
        if not _live(g, now):
            continue
        actions = _actions(g)
        if actions is None:
            return None
        held |= actions
    return frozenset(held)


async def limit_check(
    conn: AsyncConnection,
    person: str,
    action: str,
    amount: Decimal,
    currency: str,
    now: datetime | None = None,
) -> str | None:
    """Used by the payables routes after the policy decision point has allowed the action: is this amount within what the person was given.
    None means yes (or that no limit applies: an Owner's grant carries none); otherwise the refusal code."""
    now = now or datetime.now(UTC)
    covers = []
    for g in await load_grants_for_grantee(conn, person):
        held = _actions(g)
        if _live(g, now) and (held is None or action in held):
            v = g.authority.value
            covers.append(Cover(v.amount if v else None, v.currency if v else None))
    return limit_problem(covers, amount, currency, now)
