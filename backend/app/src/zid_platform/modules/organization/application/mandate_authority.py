"""Authorizing one use of a KYB mandate (ZID-CP-WF06 07.07 and 08.2, KYB+08).

ALLOW only when every condition holds at once; anything else is DENY with the first reason, and nothing is inferred from a badge or text:

    the company's grade allows the act  &&  the mandate is current and not revoked  &&  the document it rests on is still active
    &&  the act is one the mandate names  &&  the quorum co-signed these exact terms  &&  the currency is the mandate's
    &&  the amount is within the per-use ceiling  &&  the cumulative cap is reserved atomically under one idempotency key

The cumulative reservation locks the mandate row, so concurrent calls are serialised and can never pass the cap (QA-35); the same idempotency key
returns the first answer and is never counted twice (QA-40). A co-signature counts only for the terms hash it was given (QA-36).
"""

from __future__ import annotations

import hashlib
import json
import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncConnection

from zid_platform.modules.evidence.ports import AuditFacts, EvidenceClass, record_audit


def terms_hash(*, mandate_id: str, person: str, powers: list[str] | tuple[str, ...], valid_from: datetime, valid_to: datetime | None,
               max_each_minor: int | None, max_cumulative_minor: int | None, currency: str | None, authority_document_id: str | None,
               signers_required: int) -> str:  # fmt: skip
    """The exact terms a co-signer agrees to, as a hash: any change (amount, delegate, act, dates) is a different hash."""
    canon = json.dumps({
        "mandate_id": mandate_id, "person": person, "powers": sorted(powers), "valid_from": valid_from.isoformat(),
        "valid_to": valid_to.isoformat() if valid_to else None, "max_each_minor": max_each_minor, "max_cumulative_minor": max_cumulative_minor,
        "currency": currency, "authority_document_id": authority_document_id, "signers_required": signers_required,
    }, sort_keys=True, separators=(",", ":"))  # fmt: skip
    return hashlib.sha256(canon.encode()).hexdigest()


async def _deny(
    conn: AsyncConnection,
    tenant_id: str,
    actor: str,
    mandate_id: str,
    action: str,
    reason: str,
    now: datetime,
) -> dict[str, Any]:
    await record_audit(conn, tenant_id, AuditFacts(
        event_type="organization.kyb_mandate.use_denied", actor_type="HUMAN", action="authorize", target_type="kyb_mandate", target_ref=mandate_id,
        outcome="DENIED", evidence_class=EvidenceClass.E2, occurred_at=now, actor_principal_id=actor, reason_code=reason, source_service="organization",
        source_event_id=str(uuid.uuid4()), details={"action": action},
    ))  # fmt: skip
    return {"decision": "DENY", "reason": reason, "mandate_id": mandate_id}


async def authorize(conn: AsyncConnection, tenant_id: str, *, actor: str, mandate_id: str, action: str, amount_minor: int | None,
                    currency: str | None, resource: str | None, idempotency_key: str, now: datetime) -> dict[str, Any]:  # fmt: skip
    from zid_platform.modules.organization.application import kyb_assessment
    from zid_platform.modules.organization.application.authority_documents import state as doc_state

    m = (
        await conn.execute(
            text("SELECT * FROM org.kyb_mandate WHERE mandate_id = :m FOR UPDATE"),
            {"m": uuid.UUID(mandate_id)},
        )
    ).first()
    if m is None:
        return await _deny(conn, tenant_id, actor, mandate_id, action, "MANDATE_NOT_FOUND", now)
    if str(m.person) != actor:
        return await _deny(
            conn, tenant_id, actor, mandate_id, action, "NOT_THE_MANDATE_HOLDER", now
        )
    prior = (await conn.execute(text("SELECT action, amount_minor, currency FROM org.kyb_mandate_use WHERE mandate_id = :m AND idempotency_key = :k"),
                                {"m": m.mandate_id, "k": idempotency_key})).first()  # fmt: skip
    if prior is not None:
        if (prior.action, prior.amount_minor, prior.currency) != (action, amount_minor, currency):
            return await _deny(
                conn, tenant_id, actor, mandate_id, action, "IDEMPOTENCY_KEY_REUSED", now
            )
        return {
            "decision": "ALLOW",
            "reason": "ALREADY_ALLOWED",
            "mandate_id": mandate_id,
        }  # the first answer, never counted twice
    why = None
    if m.revoked_at is not None:
        why = "MANDATE_REVOKED"
    elif now < m.valid_from or (m.valid_to is not None and now >= m.valid_to):
        why = "MANDATE_NOT_CURRENT"
    elif action not in m.powers:
        why = "ACTION_OUT_OF_SCOPE"  # an invoice mandate never signs a contract (QA-37); an unlisted act fails closed
    if why is None and m.authority_document_id is not None:
        d = (
            await conn.execute(
                text("SELECT * FROM org.kyb_authority_document WHERE document_id = :d"),
                {"d": m.authority_document_id},
            )
        ).first()
        if d is None or doc_state(d, now) != "ACTIVE":
            why = "ROOT_AUTHORITY_NOT_ACTIVE"
    if (
        why is None
        and action
        not in (await kyb_assessment.allowed(conn, tenant_id, person=actor, now=now)).actions
    ):
        why = "COMPANY_CLAIMS_INSUFFICIENT"
    if why is None and m.second_signatory_required:
        signed = (await conn.execute(text("SELECT count(*) FROM org.kyb_mandate_cosign WHERE mandate_id = :m AND terms_hash = :h"),
                                     {"m": m.mandate_id, "h": m.terms_hash})).scalar()  # fmt: skip
        if int(signed or 0) < max(1, int(m.signers_required) - 1):
            why = "QUORUM_NOT_MET"
    if why is None and m.currency is not None:
        if amount_minor is None:
            why = "AMOUNT_REQUIRED"
        elif currency != m.currency:
            why = "CURRENCY_MISMATCH"  # never converted without an authorized rule (QA-39)
        elif m.max_each_minor is not None and amount_minor > m.max_each_minor:
            why = "OVER_PER_USE_CEILING"
        elif m.max_cumulative_minor is not None:
            used = (await conn.execute(text("SELECT coalesce(sum(amount_minor), 0) FROM org.kyb_mandate_use WHERE mandate_id = :m"),
                                       {"m": m.mandate_id})).scalar()  # fmt: skip
            if int(used or 0) + amount_minor > m.max_cumulative_minor:
                why = "OVER_CUMULATIVE_CAP"
    if why:
        return await _deny(conn, tenant_id, actor, mandate_id, action, why, now)
    await conn.execute(
        text("INSERT INTO org.kyb_mandate_use (use_id, tenant_id, mandate_id, action, amount_minor, currency, resource, idempotency_key, used_at) "
             "VALUES (:u, :t, :m, :a, :amt, :c, :r, :k, :now)"),
        {"u": uuid.uuid4(), "t": uuid.UUID(tenant_id), "m": m.mandate_id, "a": action, "amt": amount_minor, "c": currency, "r": resource,
         "k": idempotency_key, "now": now},
    )  # fmt: skip
    return {"decision": "ALLOW", "reason": "WITHIN_MANDATE", "mandate_id": mandate_id}
