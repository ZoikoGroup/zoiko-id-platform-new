"""Zoiko iD Pass claim schemas and issuance eligibility (ZID-CP-WF11 05.01-05.02, 06 Issuer admission & claim policy, PASS-01).

A claim schema is proposed, then approved by a different person; an approved version never changes, and a newer approved version supersedes it.
Eligibility reads the WF-01 case, its latest committed decision and the claim it left (verify.idv_case_claim): nothing is copied or re-decided.
"""

from __future__ import annotations

import json
import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncConnection

from zid_platform import single_operator
from zid_platform.modules.verification.application import idv_case as svc
from zid_platform.modules.verification.domain import pass_eligibility as pe


def _schema(r: Any) -> pe.ClaimSchema:
    claims = r.claims if isinstance(r.claims, list) else json.loads(r.claims)
    return pe.ClaimSchema(r.schema_id, r.version, r.market, tuple(pe.ClaimRule(c["claim"], tuple(c["required_assertions"])) for c in claims),
                          r.min_grade, tuple(r.allowed_formats), r.max_source_age_days, r.status)  # fmt: skip


def _view(s: pe.ClaimSchema) -> dict[str, Any]:
    return {"schema_id": s.schema_id, "version": s.version, "market": s.market, "status": s.status, "min_grade": s.min_grade,
            "allowed_formats": list(s.allowed_formats), "max_source_age_days": s.max_source_age_days,
            "claims": [{"claim": c.claim, "required_assertions": list(c.required_assertions)} for c in s.claims]}  # fmt: skip


_COLS = (
    "schema_id, version, market, claims, min_grade, allowed_formats, max_source_age_days, status"
)


async def propose(
    conn: AsyncConnection, body: dict[str, Any], *, actor: str, now: datetime
) -> dict[str, Any]:
    s = pe.parse_schema(body)
    if not s.schema_id or len(s.schema_id) > 64:
        raise pe.PassSchemaError("SCHEMA_INVALID", "schema_id is required (at most 64 characters).")
    version = (await conn.execute(text("SELECT coalesce(max(version), 0) + 1 FROM verify.pass_claim_schema WHERE schema_id = :i"),
                                  {"i": s.schema_id})).scalar_one()  # fmt: skip
    await conn.execute(
        text("INSERT INTO verify.pass_claim_schema (schema_id, version, market, claims, min_grade, allowed_formats, max_source_age_days, status, proposed_by, proposed_at) "
             "VALUES (:i, :v, :m, CAST(:c AS jsonb), :g, :f, :a, 'DRAFT', :by, :now)"),
        {"i": s.schema_id, "v": version, "m": s.market, "c": json.dumps([{"claim": c.claim, "required_assertions": list(c.required_assertions)} for c in s.claims]),
         "g": s.min_grade, "f": list(s.allowed_formats), "a": s.max_source_age_days, "by": uuid.UUID(actor), "now": now},
    )  # fmt: skip
    return {**_view(s), "version": version, "status": "DRAFT"}


async def approve(
    conn: AsyncConnection, schema_id: str, version: int, *, actor: str, now: datetime
) -> dict[str, Any]:
    actor = single_operator.counterparty(actor)  # one operator: recorded as the direct approver
    row = (await conn.execute(text(f"SELECT {_COLS}, proposed_by FROM verify.pass_claim_schema WHERE schema_id = :i AND version = :v FOR UPDATE"),
                              {"i": schema_id, "v": version})).first()  # fmt: skip
    if row is None:
        raise pe.PassSchemaError("SCHEMA_NOT_FOUND")
    if row.status != "DRAFT":
        raise pe.PassSchemaError("SCHEMA_NOT_DRAFT", f"Version {version} is {row.status}.")
    if str(row.proposed_by) == actor:
        raise pe.PassSchemaError(
            "SECOND_APPROVER_REQUIRED", "The proposer cannot approve their own schema."
        )
    await conn.execute(
        text(
            "UPDATE verify.pass_claim_schema SET status = 'RETIRED' WHERE schema_id = :i AND status = 'APPROVED'"
        ),
        {"i": schema_id},
    )
    await conn.execute(
        text(
            "UPDATE verify.pass_claim_schema SET status = 'APPROVED', approved_by = :by, approved_at = :now WHERE schema_id = :i AND version = :v"
        ),
        {"by": uuid.UUID(actor), "now": now, "i": schema_id, "v": version},
    )
    return {**_view(_schema(row)), "status": "APPROVED"}


async def approved_schema(conn: AsyncConnection, schema_id: str) -> pe.ClaimSchema | None:
    row = (await conn.execute(text(f"SELECT {_COLS} FROM verify.pass_claim_schema WHERE schema_id = :i AND status = 'APPROVED'"),
                              {"i": schema_id})).first()  # fmt: skip
    return _schema(row) if row else None


async def list_schemas(
    conn: AsyncConnection, *, status: str, market: str | None
) -> list[dict[str, Any]]:
    """The approved (or waiting-for-approval) claim schemas, newest version first. Claim names only: no personal data."""
    rows = (await conn.execute(
        text(f"SELECT {_COLS} FROM verify.pass_claim_schema WHERE status = :s AND (CAST(:m AS text) IS NULL OR upper(market) = CAST(:m AS text)) ORDER BY schema_id, version DESC LIMIT 200"),
        {"s": status, "m": market},
    )).all()  # fmt: skip
    return [_view(_schema(r)) for r in rows]


async def source_for(conn: AsyncConnection, case: svc.Case) -> pe.Source:
    hist = await svc.history(conn, case.case_id)
    last = hist[-1] if hist else {}
    claim = (await conn.execute(text("SELECT claim_id, status, grade, performed_at, valid_until FROM verify.idv_case_claim WHERE case_id = :c"),
                                {"c": uuid.UUID(case.case_id)})).first()  # fmt: skip
    return pe.Source(
        case_id=case.case_id, market=case.market, decision=case.decision.value, decision_version=case.version, policy_version=case.policy_version,
        allowed_assertions=tuple(last.get("allowed") or ()) if case.decision.value == "APPROVED" else (), withdrawn=case.withdrawn_at is not None,
        claim_id=str(claim.claim_id) if claim else None, claim_status=claim.status if claim else None, claim_grade=claim.grade if claim else None,
        performed_at=claim.performed_at if claim else None, valid_until=claim.valid_until if claim else None,
    )  # fmt: skip


async def eligibility(
    conn: AsyncConnection, case: svc.Case, schema_id: str, fmt: str, now: datetime
) -> dict[str, Any]:
    source = await source_for(conn, case)
    schema = await approved_schema(conn, schema_id)
    return pe.evaluate(source, schema, fmt, now).to_contract(source, schema, fmt)
