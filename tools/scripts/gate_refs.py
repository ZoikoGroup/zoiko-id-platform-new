"""Which document's gate a sign-off approves (ZID Project Closure and Engineering Addendum, A01). Standard library only.

Five documents each use "G3" for a different obligation, so a bare "G3" says nothing. A gate reference is (source document, source revision, local gate code). The register
(`backend/config/release/gate-register.json`) lists the known references. An applicability record, approved by the release owner for one release cell and action, lists the
references that action needs, each with its criteria and signer roles. A sign-off counts for a requirement only when it names exactly that reference in the current context
(the cell fingerprint and the head of the evidence ledger), is an approval, has not expired, and nothing in the same context rejects or withdraws it.

Every finding starts with a code, so a comparison run and an enforcing run say the same thing. Nothing here rewrites a sign-off or guesses a source for an old one.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from datetime import datetime
from typing import Any

Ref = tuple[str, str, str]  # (source_id, source_revision, gate_id)


def label(ref: Ref) -> str:
    return f"{ref[0]} v{ref[1]} {ref[2]}"


def known_refs(register: Mapping[str, Any]) -> set[Ref]:
    return {(str(s["source_id"]), str(s["source_revision"]), str(s["gate_id"])) for s in register.get("sources", [])}


def _ref(d: Mapping[str, Any]) -> Ref:
    return (str(d.get("source_id") or ""), str(d.get("source_revision") or ""), str(d.get("gate_id") or ""))


def _signoff_ref(s: Any) -> Ref:
    return (s.source_id, s.source_revision, s.gate_id)


def _expired(s: Any, now: datetime) -> bool:
    if not s.expires_at:
        return False
    try:
        return datetime.fromisoformat(s.expires_at) <= now
    except (ValueError, TypeError):
        return True  # an unreadable or timezone-less expiry is not a valid approval


def gate_problems(
    signoffs: Sequence[Any], applicability: Mapping[str, Any] | None, register: Mapping[str, Any], *, fingerprint: str, ledger_head: str, implementers: Sequence[str], now: datetime
) -> list[str]:
    """Every reason the gate references do not clear this cell. Empty means every required gate is approved by its own criteria and signers."""
    required = list((applicability or {}).get("required") or [])
    if not applicability or not applicability.get("action") or not required:
        return ["GATE_APPLICABILITY_UNKNOWN: there is no approved applicability record saying which gates this release and action need"]
    out: list[str] = []
    if applicability.get("cell_fingerprint") != fingerprint:
        out.append("GATE_CONTEXT_CHANGED: the applicability record is for another release cell")

    for s in signoffs:
        if not (s.source_id and s.source_revision and s.gate_id):
            out.append(f"GATE_SOURCE_REQUIRED: the sign-off by {s.role} ({s.gate_id or 'no gate'}) does not say which document and revision it approves")
        elif s.fingerprint != fingerprint or s.evidence_head != ledger_head:
            out.append(f"GATE_CONTEXT_CHANGED: {s.role} signed {label(_signoff_ref(s))} for an earlier build, configuration, policy or evidence set; a fresh review is needed")

    known = known_refs(register)
    current = [s for s in signoffs if s.fingerprint == fingerprint and s.evidence_head == ledger_head]
    for need in required:
        ref = _ref(need)
        name = label(ref)
        criteria, roles = set(need.get("criteria") or []), set(need.get("roles") or [])
        if ref not in known:
            out.append(f"GATE_MAPPING_UNKNOWN: {name} is not in the gate register")
            continue
        if not criteria or not roles:
            out.append(f"GATE_APPLICABILITY_UNKNOWN: {name} lists no criteria or no signer role")
            continue
        here = [s for s in current if _signoff_ref(s) == ref]
        against = sorted({f"{s.role} ({s.decision})" for s in here if s.decision != "approve"})
        if against:
            out.append(f"GATE_CONFLICT: {name} is rejected or withdrawn by {', '.join(against)}")
        valid = [s for s in here if s.decision == "approve" and not _expired(s, now) and s.person not in implementers]
        for role in sorted(roles - {s.role for s in valid}):
            out.append(f"GATE_NOT_MET: {name} has no valid sign-off from {role}")
        for criterion in sorted(criteria - {c for s in valid for c in s.criteria}):
            out.append(f"GATE_NOT_MET: {name} criterion {criterion} is not covered by a valid sign-off")
    return out
