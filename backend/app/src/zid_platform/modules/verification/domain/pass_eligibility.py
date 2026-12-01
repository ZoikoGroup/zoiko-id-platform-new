"""Zoiko iD Pass claim eligibility (ZID-CP-WF11 04 Invariant A, 05.01-05.02, PASS-01). Pure domain.

Only a FINAL, APPROVED proofing decision, a VALID and unexpired case claim, and an APPROVED claim schema for that market can make an issuance offer
possible. Each claim the schema lists is offered only when the decision's own allowed assertions cite every assertion that claim needs; there is no
claim without cited evidence (QA-PASS-009). A claim schema is approved by someone other than its proposer (12 Governance/release).

The Pass never re-decides identity: it reads the WF-01 case and its claim and reports what they support. Reason codes only; no personal data.
"""

from __future__ import annotations

import re
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from typing import Any

# lowest to highest (verify.idv_case_claim.grade); the order is the evidence strength the case actually reached
GRADES = ("FACE_MATCH_NO_LIVENESS", "AUTOMATED_NO_CHIP", "REVIEWED_NO_CHIP", "CHIP_VERIFIED")
FORMATS = frozenset({"SD_JWT_VC", "W3C_VC_JOSE", "MSO_MDOC"})
_CLAIM = re.compile(r"^[a-z][a-z0-9_]{1,63}$")
_ASSERTION = re.compile(r"^[A-Z][A-Z0-9_]{2,79}$")


class PassSchemaError(ValueError):
    def __init__(self, code: str, detail: str = "") -> None:
        super().__init__(f"{code}: {detail}" if detail else code)
        self.code, self.detail = code, detail


@dataclass(frozen=True, slots=True)
class ClaimRule:
    claim: str  # e.g. identity_verified, age_over_18
    required_assertions: tuple[str, ...]  # every one must be in the decision's allowed assertions


@dataclass(frozen=True, slots=True)
class ClaimSchema:
    schema_id: str
    version: int
    market: str
    claims: tuple[ClaimRule, ...]
    min_grade: str
    allowed_formats: tuple[str, ...]
    max_source_age_days: int
    status: str = "DRAFT"  # DRAFT | APPROVED | RETIRED


@dataclass(frozen=True, slots=True)
class Source:
    """What eligibility reads of a WF-01 case: its latest committed decision and the claim it left. No document data."""

    case_id: str
    market: str
    decision: str  # APPROVED | REVIEW_REQUIRED | REJECTED | INDETERMINATE | ABANDONED
    decision_version: int
    policy_version: str
    allowed_assertions: tuple[str, ...]
    withdrawn: bool
    claim_id: str | None
    claim_status: str | None  # VALID | REVOKED | ...
    claim_grade: str | None
    performed_at: datetime | None
    valid_until: datetime | None


@dataclass(frozen=True, slots=True)
class Eligibility:
    eligible: bool
    reasons: tuple[str, ...]
    claims: tuple[dict[str, str], ...] = field(default_factory=tuple)  # [{claim, evidence_ref}]
    omitted: tuple[str, ...] = ()  # claims the evidence does not support

    def to_contract(self, source: Source, schema: ClaimSchema | None, fmt: str) -> dict[str, Any]:
        return {
            "eligible": self.eligible,
            "code": None if self.eligible else "ISSUANCE_NOT_ELIGIBLE",
            "reasons": list(self.reasons),
            "claims": [dict(c) for c in self.claims],
            "omitted_claims": list(self.omitted),
            "source": {
                "case_id": source.case_id,
                "decision_version": source.decision_version,
                "policy_version": source.policy_version,
                "grade": source.claim_grade,
            },
            "schema": {"schema_id": schema.schema_id, "version": schema.version}
            if schema
            else None,
            "format": fmt,
        }


def parse_schema(body: Mapping[str, Any]) -> ClaimSchema:
    """Validate a proposed schema. Raises PassSchemaError."""
    claims = body.get("claims") or []
    if not isinstance(claims, Sequence) or not claims:
        raise PassSchemaError("SCHEMA_INVALID", "At least one claim is required.")
    rules: list[ClaimRule] = []
    for c in claims:
        name, req = (
            str(c.get("claim", "")),
            tuple(str(a) for a in (c.get("required_assertions") or ())),
        )
        if not _CLAIM.match(name):
            raise PassSchemaError("SCHEMA_INVALID", f"Claim name {name!r} is not allowed.")
        if not req or not all(_ASSERTION.match(a) for a in req):
            raise PassSchemaError(
                "CLAIM_WITHOUT_EVIDENCE", f"{name} must cite at least one proofing assertion."
            )
        if name.startswith("age_over_") and "CHIP_DATA_ISSUER_SIGNED" not in req:
            # 05.06 item 1: an age threshold comes only from a trusted, issuer-signed date of birth, never a typed or optical reading
            raise PassSchemaError(
                "AGE_CLAIM_NEEDS_TRUSTED_BIRTH_DATE",
                f"{name} must require CHIP_DATA_ISSUER_SIGNED.",
            )
        rules.append(ClaimRule(name, req))
    if len({r.claim for r in rules}) != len(rules):
        raise PassSchemaError("SCHEMA_INVALID", "A claim is listed twice.")
    if "date_of_birth" in {r.claim for r in rules}:
        raise PassSchemaError(
            "SCHEMA_INVALID",
            "date_of_birth is not offered; use an issuer-signed age_over_N claim (05.06).",
        )
    grade, fmts = (
        str(body.get("min_grade", "")),
        tuple(str(f) for f in (body.get("allowed_formats") or ())),
    )
    if grade not in GRADES:
        raise PassSchemaError("SCHEMA_INVALID", "min_grade is not a known grade.")
    if not fmts or not set(fmts) <= FORMATS:
        raise PassSchemaError(
            "SCHEMA_INVALID",
            "allowed_formats must be drawn from " + ", ".join(sorted(FORMATS)) + ".",
        )
    age = int(body.get("max_source_age_days") or 0)
    if not 1 <= age <= 3650:
        raise PassSchemaError("SCHEMA_INVALID", "max_source_age_days must be between 1 and 3650.")
    market = str(body.get("market", "")).upper()
    if not re.match(r"^[A-Z]{2}$", market):
        raise PassSchemaError("SCHEMA_INVALID", "market must be an ISO 3166-1 alpha-2 code.")
    return ClaimSchema(str(body.get("schema_id", "")), 0, market, tuple(rules), grade, fmts, age)


def evaluate(source: Source, schema: ClaimSchema | None, fmt: str, now: datetime) -> Eligibility:
    """Every reason that applies, not only the first; eligible only when there is none and at least one claim is supported."""
    reasons: list[str] = []
    if source.decision == "REVIEW_REQUIRED":
        reasons.append(
            "SOURCE_REVIEW_PENDING"
        )  # WF-04: no issuance while a reviewer is still required (QA-PASS-002)
    elif source.decision != "APPROVED":
        reasons.append("SOURCE_NOT_APPROVED")
    if source.withdrawn:
        reasons.append("SOURCE_WITHDRAWN")
    if (
        source.claim_id is None
        or source.claim_status != "VALID"
        or (source.valid_until is not None and source.valid_until <= now)
    ):
        reasons.append("SOURCE_CLAIM_NOT_VALID")
    if schema is None or schema.status != "APPROVED":
        reasons.append("SCHEMA_NOT_APPROVED")
        return Eligibility(False, tuple(reasons))
    if schema.market != source.market.upper():
        reasons.append("MARKET_NOT_SUPPORTED")  # QA-PASS-003
    if fmt not in schema.allowed_formats:
        reasons.append("FORMAT_NOT_SUPPORTED")
    if (
        source.claim_grade is None
        or source.claim_grade not in GRADES
        or GRADES.index(source.claim_grade) < GRADES.index(schema.min_grade)
    ):
        reasons.append("ASSURANCE_BELOW_FLOOR")  # QA-PASS-004
    if source.performed_at is not None and now - source.performed_at > timedelta(
        days=schema.max_source_age_days
    ):
        reasons.append("SOURCE_TOO_OLD")
    have = set(source.allowed_assertions)
    ref = f"idv_case:{source.case_id}:v{source.decision_version}:claim:{source.claim_id}"
    claims = tuple(
        {"claim": r.claim, "evidence_ref": ref}
        for r in schema.claims
        if set(r.required_assertions) <= have
    )
    omitted = tuple(r.claim for r in schema.claims if not set(r.required_assertions) <= have)
    if not claims:
        reasons.append("NO_SUPPORTED_CLAIM")  # QA-PASS-009
    if reasons:
        return Eligibility(False, tuple(dict.fromkeys(reasons)), omitted=omitted)
    return Eligibility(True, (), claims, omitted)
