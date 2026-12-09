"""Authority use cases over the database (ZID-MANDATE-001 §2.1, §7; ZID-AUTHZ-001 §6.1).

Roots come from the organization module through its port; this module never reads org.* tables.
A root that is STALE or CONFLICTED reaches the resolver as stale (fresh_until in the past), and an
unusable root as revoked, so the domain rules in `grants.py` decide exactly as they do in tests.
"""

from __future__ import annotations

from collections.abc import Iterable
from datetime import datetime

from sqlalchemy.ext.asyncio import AsyncConnection

from zid_platform.modules.authority.domain.algebra import (
    ANY,
    Authority,
    Request,
    ValueLimit,
    Window,
)
from zid_platform.modules.authority.domain.grants import (
    AuthorityError,
    AuthorityRoot,
    Decision,
    Grant,
    GrantStatus,
    Resolution,
    RootAssurance,
    RootStatus,
    authorize,
    resolve_chain,
    validate_child_grant,
)
from zid_platform.modules.authority.infrastructure.grant_store import (
    grants_missing_evidence,
    insert_grant,
    load_chain,
    load_grant,
    load_grants_for_grantee,
    set_evidence_ref,
    set_grant_status,
)
from zid_platform.modules.evidence.ports import AuditFacts, EvidenceClass, record_audit
from zid_platform.modules.organization.ports import RootReader, RootView, read_root


def as_authority_root(v: RootView) -> AuthorityRoot:
    fresh_until = v.valid_from if v.stale else v.fresh_until
    value = (
        ValueLimit(v.value_limit, v.currency) if v.value_limit is not None and v.currency else None
    )
    return AuthorityRoot(
        root_id=v.root_id,
        tenant_id=v.tenant_id,
        organization_id=v.organization_id,
        holder_principal_id=v.holder_principal_id,
        assurance=RootAssurance(v.assurance),
        status=RootStatus.ACTIVE if (v.usable or v.stale) else RootStatus.REVOKED,
        window=Window(v.valid_from, v.valid_to),
        fresh_until=fresh_until,
        authority=Authority(
            actions=v.scope_actions if v.scope_actions is not None else ANY, value=value
        ),
    )


async def _roots_for(
    conn: AsyncConnection, tenant_id: str, grants: Iterable[Grant], reader: RootReader
) -> dict[str, AuthorityRoot]:
    out: dict[str, AuthorityRoot] = {}
    for g in grants:
        if g.root_id and g.root_id not in out:
            view = await reader(conn, tenant_id, g.root_id)
            if view is not None:
                out[g.root_id] = as_authority_root(view)
    return out


async def resolve(
    conn: AsyncConnection,
    *,
    tenant_id: str,
    grant_id: str,
    risk_level: int,
    now: datetime,
    reader: RootReader = read_root,
) -> Resolution:
    chain = await load_chain(conn, grant_id)
    roots = await _roots_for(conn, tenant_id, chain.values(), reader)
    return resolve_chain(
        grant_id, tenant_id=tenant_id, grants=chain, roots=roots, now=now, risk_level=risk_level
    )


async def authorize_request(
    conn: AsyncConnection,
    *,
    tenant_id: str,
    grantee_id: str,
    request: Request,
    risk_level: int,
    reader: RootReader = read_root,
) -> Decision:
    """Default deny; one complete chain must cover the whole request (no stitching)."""
    candidates = await load_grants_for_grantee(conn, grantee_id)
    grants: dict[str, Grant] = {}
    for g in candidates:
        grants |= await load_chain(conn, g.grant_id)
    roots = await _roots_for(conn, tenant_id, grants.values(), reader)
    return authorize(
        request,
        [g.grant_id for g in candidates],
        tenant_id=tenant_id,
        grants=grants,
        roots=roots,
        risk_level=risk_level,
    )


async def record_grant_issuance(
    conn: AsyncConnection,
    grant: Grant,
    *,
    actor_principal_id: str | None,
    actor_type: str,
    risk_level: int,
    now: datetime,
    source_service: str = "authority",
    reason_code: str | None = None,
) -> str | None:
    """Write the append-only audit record of a grant's issuance and point the grant at it (CR-143), exactly as the grant API does.

    That record is the evidence an access review looks for behind every mandate built on the grant (rule R-05). A grant issued anywhere else
    (the owner's grant when a company is activated, an Administrator's when invited, an owner top-up) must call this too, or every mandate on
    it reads as missing its evidence. Ids, counts and limits only, never content. Returns the audit id."""
    a = grant.authority
    audit_id = await record_audit(
        conn,
        grant.tenant_id,
        AuditFacts(
            event_type="authority.grant.issued",
            actor_type=actor_type,
            action="issue",
            target_type="authority_grant",
            target_ref=grant.grant_id,
            outcome="SUCCESS",
            evidence_class=EvidenceClass.E3,
            occurred_at=now,
            actor_principal_id=actor_principal_id,
            reason_code=reason_code,
            source_service=source_service,
            source_event_id=grant.grant_id,
            details={
                "grantee_principal_id": grant.grantee_principal_id,
                "grant_type": grant.grant_type.value,
                "parent_grant_id": grant.parent_grant_id,
                "authority_root_assertion_id": grant.root_id,
                "actions": None if a.actions is ANY else len(a.actions),  # type: ignore[arg-type]
                "risk_class": risk_level,
                "valid_from": a.window.valid_from.isoformat() if a.window.valid_from else None,
                "valid_to": a.window.valid_to.isoformat() if a.window.valid_to else None,
                "delegation_allowed": grant.delegation_allowed,
            },
        ),
    )
    if audit_id:
        await set_evidence_ref(conn, grant.grant_id, audit_id)
    return audit_id


async def grant_evidence_backfill_pass(conn: AsyncConnection, now: datetime) -> int:
    """Give every active grant issued before CR-143 reached its path (a company's first owner grant, an invited Administrator's, an owner
    top-up) the record of its issuance, so mandates built on it stop reading as missing their evidence (access readiness rule R-05).

    The record is written now and says so (reason EVIDENCE_BACKFILL): it does not pretend to be from the day the grant was issued. One grant
    that fails is logged and never stops the others; once every grant has one, a pass does nothing. Returns how many were recorded."""
    import logging

    from zid_db import in_tenant

    done = 0
    for tenant, grant_id in await grants_missing_evidence(conn):
        try:
            async with conn.begin_nested(), in_tenant(conn, tenant):
                grant = await load_grant(conn, grant_id)
                if grant is None or grant.status is not GrantStatus.ACTIVE:
                    continue
                if await record_grant_issuance(
                    conn,
                    grant,
                    actor_principal_id=None,
                    actor_type="SYSTEM",
                    risk_level=3,
                    now=now,
                    reason_code="EVIDENCE_BACKFILL",
                ):
                    done += 1
        except Exception:
            logging.getLogger(__name__).exception(
                "could not record the issuance evidence of grant %s", grant_id
            )
    return done


async def issue_grant(
    conn: AsyncConnection,
    grant: Grant,
    *,
    risk_level: int,
    now: datetime,
    reader: RootReader = read_root,
) -> Grant:
    """Issuance gate (MANDATE §2.1): a child must fit inside its parent's effective authority;
    a top grant must resolve to a qualifying root held by the grantor."""
    if grant.parent_grant_id is not None:
        chain = await load_chain(conn, grant.parent_grant_id)
        roots = await _roots_for(conn, grant.tenant_id, chain.values(), reader)
        problems = validate_child_grant(
            grant, grants=chain, roots=roots, now=now, risk_level=risk_level
        )
    else:
        roots = await _roots_for(conn, grant.tenant_id, [grant], reader)
        res = resolve_chain(
            grant.grant_id,
            tenant_id=grant.tenant_id,
            grants={grant.grant_id: grant},
            roots=roots,
            now=now,
            risk_level=risk_level,
        )
        problems = list(res.codes)
    if problems:
        raise AuthorityError(problems[0], ", ".join(problems))
    await insert_grant(conn, grant)
    return grant


async def revoke_grant(conn: AsyncConnection, grant_id: str) -> Grant:
    """Terminal for this grant ID; every descendant stops resolving at once (revocation dominance)."""
    return await set_grant_status(conn, grant_id, GrantStatus.REVOKED)
