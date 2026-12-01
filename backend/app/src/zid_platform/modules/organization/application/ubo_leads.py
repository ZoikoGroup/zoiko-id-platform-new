"""UBO research leads (ZID-CP-WF06 07.04, KYB+12).

An analyst or an AI research assistant proposes one ownership or control link with its citations. The proposal is quarantined: it is not part of
the ownership graph and changes no claim. A reviewer other than its author decides each lead on its own. Accepting it records a new graph version
whose link cites the lead's sources and the lead itself (07.04 item 4); rejecting it keeps it on record. A lead with no citation is UNSUPPORTED
and can never be accepted (07.04 item 1), and AI output never decides anything (item 2): the deterministic graph rules still judge the result.
"""

from __future__ import annotations

import json
import uuid
from datetime import datetime
from decimal import Decimal
from typing import Any

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncConnection

from zid_platform.modules.evidence.ports import AuditFacts, EvidenceClass, record_audit
from zid_platform.modules.organization.application import ownership_service
from zid_platform.modules.organization.domain import ownership as own

KINDS = {k.value for k in own.Kind}
MAX_CITATIONS = 10


def _proposal(p: dict[str, Any]) -> dict[str, Any]:
    """The one link proposed: its ends, the owner's kind (when new to the graph), and either a share or a typed control."""
    owner, owned, kind = (
        str(p.get("owner", "")),
        str(p.get("owned", "")),
        str(p.get("owner_kind", "")),
    )
    if not own.ID.match(owner) or not own.ID.match(owned) or owner == owned or kind not in KINDS:
        raise own.OwnershipError("LEAD_PROPOSAL_INVALID", "owner, owned and owner_kind")
    out: dict[str, Any] = {"owner": owner, "owned": owned, "owner_kind": kind}
    if p.get("control"):
        ctype = p.get("control_type") or "OTHER"
        if ctype not in own.CONTROL_TYPES:
            raise own.OwnershipError("CONTROL_TYPE_INVALID", str(ctype))
        out |= {"control": True, "control_type": ctype}
    else:
        out["percent"] = own.percent_text(own._percent(p.get("percent")))
        ltype = str(p.get("type", "OWNERSHIP"))
        if ltype not in own.LINK_TYPES:
            raise own.OwnershipError("LINK_TYPE_INVALID", ltype)
        out["type"] = ltype
    return out


def _citations(items: list[dict[str, Any]]) -> list[dict[str, str]]:
    """Each citation names the record, who published it, when it was read and under what licence (07.04 items 1 and 5); a quotation is kept short."""
    if len(items) > MAX_CITATIONS:
        raise own.OwnershipError("LEAD_CITATIONS_INVALID", f"at most {MAX_CITATIONS}")
    out = []
    for c in items:
        ref, issuer, at, lic = (
            str(c.get(k) or "").strip() for k in ("source_ref", "issuer", "retrieved_at", "license")
        )
        if not (0 < len(ref) <= 256 and 0 < len(issuer) <= 128 and at and 0 < len(lic) <= 64):
            raise own.OwnershipError(
                "LEAD_CITATIONS_INVALID",
                "source_ref, issuer, retrieved_at and license are required",
            )
        try:
            datetime.fromisoformat(at)
        except ValueError as e:
            raise own.OwnershipError("LEAD_CITATIONS_INVALID", "retrieved_at") from e
        out.append(
            {
                "source_ref": ref,
                "issuer": issuer,
                "retrieved_at": at,
                "license": lic,
                "quote": str(c.get("quote") or "")[:500],
            }
        )
    return out


def view(r: Any) -> dict[str, Any]:
    return {
        "lead_id": str(r.lead_id), "case_id": str(r.case_id), "target": r.target, "proposal": r.proposal, "citations": r.citations,
        "origin": r.origin, "model_version": r.model_version, "status": r.status, "created_by": str(r.created_by),
        "created_at": r.created_at.isoformat(), "decided_by": str(r.decided_by) if r.decided_by else None,
        "decided_at": r.decided_at.isoformat() if r.decided_at else None, "reason": r.reason,
        "graph_id": str(r.graph_id) if r.graph_id else None,
    }  # fmt: skip


async def _audit(
    conn: AsyncConnection,
    tenant_id: str,
    actor: str,
    action: str,
    lead_id: str,
    now: datetime,
    details: dict[str, Any],
) -> None:
    await record_audit(conn, tenant_id, AuditFacts(
        event_type=f"organization.ubo_lead.{action}", actor_type="HUMAN", action=action, target_type="ubo_research_lead", target_ref=lead_id,
        outcome="SUCCESS", evidence_class=EvidenceClass.E2, occurred_at=now, actor_principal_id=actor, source_service="organization",
        source_event_id=str(uuid.uuid5(uuid.NAMESPACE_URL, f"lead:{lead_id}:{action}")), details=details,
    ))  # fmt: skip


async def propose(conn: AsyncConnection, tenant_id: str, *, actor: str, case_id: str, target: str, proposal: dict[str, Any],
                  citations: list[dict[str, Any]], origin: str, model_version: str | None, now: datetime) -> dict[str, Any]:  # fmt: skip
    if origin not in ("ANALYST", "AI_ASSISTANT") or (
        origin == "AI_ASSISTANT" and not model_version
    ):
        raise own.OwnershipError("LEAD_ORIGIN_INVALID", "an AI lead names its model version")
    if not own.ID.match(target):
        raise own.OwnershipError("TARGET_INVALID", target)
    if (
        await conn.execute(
            text("SELECT 1 FROM org.kyb_case WHERE case_id = :c"), {"c": uuid.UUID(case_id)}
        )
    ).first() is None:
        raise own.OwnershipError(
            "CASE_NOT_FOUND", case_id
        )  # read under the company's row-level security: another company's case is not found
    p, cites = _proposal(proposal), _citations(citations)
    status = "QUARANTINED" if cites else "UNSUPPORTED"
    row = (await conn.execute(
        text("INSERT INTO org.ubo_research_lead (lead_id, tenant_id, case_id, target, proposal, citations, origin, model_version, status, created_by, "
             "created_at) VALUES (:l, :t, :c, :tg, CAST(:p AS jsonb), CAST(:ci AS jsonb), :o, :m, :s, :by, :now) RETURNING *"),
        {"l": uuid.uuid4(), "t": uuid.UUID(tenant_id), "c": uuid.UUID(case_id), "tg": target, "p": json.dumps(p), "ci": json.dumps(cites),
         "o": origin, "m": model_version, "s": status, "by": uuid.UUID(actor), "now": now},
    )).one()  # fmt: skip
    await _audit(
        conn,
        tenant_id,
        actor,
        "proposed",
        str(row.lead_id),
        now,
        {"status": status, "origin": origin, "citations": len(cites)},
    )
    return view(row)


async def leads(conn: AsyncConnection, case_id: str) -> list[dict[str, Any]]:
    rows = (await conn.execute(text("SELECT * FROM org.ubo_research_lead WHERE case_id = :c ORDER BY created_at DESC LIMIT 200"),
                               {"c": uuid.UUID(case_id)})).all()  # fmt: skip
    return [view(r) for r in rows]


async def _latest_graph(conn: AsyncConnection, target: str) -> Any:
    return (
        await conn.execute(
            text(
                "SELECT * FROM org.ownership_graph WHERE target = :t ORDER BY version DESC LIMIT 1"
            ),
            {"t": target},
        )
    ).first()


async def decide(
    conn: AsyncConnection,
    tenant_id: str,
    *,
    actor: str,
    lead_id: str,
    accept: bool,
    reason: str,
    now: datetime,
) -> dict[str, Any]:
    """One lead, by someone other than its author. Accepting adds its link to the newest version of the target's graph as a new version; the
    graph rules (no loops, no more than 100 percent) still apply, so a lead that would break them is refused, not forced in."""
    if len(reason.strip()) < 10:
        raise own.OwnershipError("REASON_TOO_SHORT", "at least 10 characters")
    lead = (
        await conn.execute(
            text("SELECT * FROM org.ubo_research_lead WHERE lead_id = :l FOR UPDATE"),
            {"l": uuid.UUID(lead_id)},
        )
    ).first()
    if lead is None:
        raise own.OwnershipError("LEAD_NOT_FOUND", lead_id)
    if str(lead.created_by) == actor:
        raise own.OwnershipError("REVIEWER_IS_AUTHOR", "a lead is decided by someone else")
    if lead.status != "QUARANTINED":
        raise own.OwnershipError(
            "LEAD_NOT_DECIDABLE", lead.status
        )  # an unsupported lead is never accepted; a decided one is final
    graph_id = None
    if accept:
        g = await _latest_graph(conn, lead.target)
        if g is None:
            raise own.OwnershipError(
                "GRAPH_NOT_FOUND", "record the company's ownership graph first"
            )
        p = dict(lead.proposal)
        entities = list(g.entities)
        if p["owner"] not in {e["id"] for e in entities}:
            entities.append({"id": p["owner"], "kind": p["owner_kind"]})
        link = {k: v for k, v in p.items() if k != "owner_kind"} | {
            "evidenced": True,
            "sources": [*(c["source_ref"] for c in lead.citations), f"lead:{lead_id}"],
        }
        saved = await ownership_service.save(conn, tenant_id, actor=actor, target=lead.target, entities=entities, links=[*g.links, link],
                                             threshold=own.percent_text(Decimal(g.threshold)), now=now)  # fmt: skip
        graph_id = saved["graph_id"]
    row = (await conn.execute(
        text("UPDATE org.ubo_research_lead SET status = :s, decided_by = :by, decided_at = :now, reason = :r, graph_id = :g WHERE lead_id = :l RETURNING *"),
        {"s": "ACCEPTED" if accept else "REJECTED", "by": uuid.UUID(actor), "now": now, "r": reason.strip()[:2000],
         "g": uuid.UUID(graph_id) if graph_id else None, "l": uuid.UUID(lead_id)},
    )).one()  # fmt: skip
    await _audit(
        conn,
        tenant_id,
        actor,
        "accepted" if accept else "rejected",
        lead_id,
        now,
        {"graph_id": graph_id or ""},
    )
    return view(row)
