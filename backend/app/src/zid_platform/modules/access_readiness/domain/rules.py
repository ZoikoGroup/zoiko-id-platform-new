"""The deterministic rule engine of the Delegated Authority & Access Readiness agent, DAARA (ZID-AG-WF-001 section 09; CR-091).

Rules R-01 to R-14 are pure functions of the metadata they are given, a versioned rule set and a trusted clock reading the caller
passes in. No clock, no I/O, no model: the same version and the same input always give the same findings and the same digest (AT-13).
Anything the engine cannot trust (bad metadata, an unsupported adapter, a clock it cannot read) is UNKNOWN and blocked, never a pass
(R-06, AT-14). A finding is a recommendation for a person; nothing here can change a right.
"""

from __future__ import annotations

import hashlib
import json
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import datetime, timedelta
from enum import StrEnum
from typing import Any

RULE_SET_VERSION = "daara-rules/3"
POLICY_VERSION = "daara-policy/1"
PURPOSE = "access_posture_review"
RESOURCE_KINDS = frozenset({"mandates", "agents"})
SUPPORTED_ADAPTERS = frozenset({"mandate-metadata/1", "agent-identity/1"})
DEFAULT_WARNING_WINDOW_DAYS = 14
UNRESTRICTED = "*"  # an authority scope that names no limit

# the mandate states the rules understand; anything else is R-06
KNOWN_STATUSES = frozenset(
    {"PENDING_APPROVAL", "ACTIVE", "PAUSED", "EXHAUSTED", "COMPLETED", "EXPIRED", "REVOKED"}
)
LIVE_STATUSES = frozenset({"ACTIVE", "PAUSED"})


class Rule(StrEnum):
    R01 = "R-01"
    R02 = "R-02"
    R03 = "R-03"
    R04 = "R-04"
    R05 = "R-05"
    R06 = "R-06"
    R07 = "R-07"
    R08 = "R-08"
    R09 = "R-09"
    R10 = "R-10"
    R11 = "R-11"
    R12 = "R-12"
    R13 = "R-13"
    R14 = "R-14"


class Outcome(StrEnum):
    CLEAN = "CLEAN"
    FINDINGS = "FINDINGS"
    UNKNOWN = "UNKNOWN"


# rule -> (finding code, severity). Severity is how serious the finding is; confidence is always DETERMINISTIC (a rule, not a guess).
FINDINGS: dict[Rule, tuple[str, str]] = {
    Rule.R01: ("EXPIRED_MANDATE", "HIGH"),
    Rule.R02: ("EXPIRING_SOON", "LOW"),
    Rule.R03: ("SPONSOR_NOT_ACTIVE", "HIGH"),
    Rule.R04: ("SCOPE_VARIANCE", "MEDIUM"),
    Rule.R05: ("EVIDENCE_GAP", "MEDIUM"),
    Rule.R06: ("UNKNOWN_STATE", "INFO"),
    # daara-rules/2: who the mandate is held by (closes the executor gaps of rules/1)
    Rule.R07: ("EXECUTOR_NOT_ACTIVE", "HIGH"),
    Rule.R08: ("AUTHORITY_BEYOND_EXECUTOR", "HIGH"),
    Rule.R09: ("SELF_REVIEW", "MEDIUM"),
    # daara-rules/3: the agent identities themselves, whether or not they hold a mandate
    Rule.R10: ("AGENT_SPONSOR_NOT_ACTIVE", "HIGH"),
    Rule.R11: ("AGENT_IDENTITY_EXPIRED", "HIGH"),
    Rule.R12: ("AGENT_IDENTITY_EXPIRING_SOON", "LOW"),
    Rule.R13: ("AGENT_NOT_PROVEN", "MEDIUM"),
    Rule.R14: ("SUSPENDED_AGENT_HOLDS_MANDATE", "MEDIUM"),
}
KNOWN_AGENT_STATUSES = frozenset(
    {"DRAFT", "PENDING_APPROVAL", "ACTIVE", "SUSPENDED", "REVOKED", "RETIRED"}
)
# a draft or a pending agent is work in progress, and a revoked or retired one is finished: only an agent that can act (or is stopped but not retired) is reviewed
LIVE_AGENT_STATUSES = frozenset({"ACTIVE", "SUSPENDED"})
EXECUTOR_AGENT = "AGENT"
EXECUTOR_PERSON = "PERSON"
SYNTHETIC_REVIEWER = "synthetic-reviewer"  # the dry run reviews as this id, so rule R-09 can be shown without a live agent
CONFIDENCE = "DETERMINISTIC"


@dataclass(frozen=True, slots=True)
class MandateFacts:
    """The approved metadata projection of one mandate: opaque ids, a state, a date and scope sets. Nothing personal."""

    mandate_id: str
    status: str
    valid_to: datetime | None
    assigned_actions: frozenset[str] | None
    assigned_tools: frozenset[str] | None
    grant_found: bool
    approved_actions: frozenset[str] | None = None
    approved_tools: frozenset[str] | None = None
    evidence_ref: str | None = None
    grant_ref: str | None = None
    sponsor_required: bool = False
    sponsor_ref: str | None = None
    sponsor_active: bool | None = None  # None: the registry could not say
    # daara-rules/2. executor_kind None means the executor was not read, and the executor rules then say nothing (a record from an older adapter).
    executor_ref: str | None = None
    executor_kind: str | None = None  # "AGENT" or "PERSON"
    executor_active: bool | None = (
        None  # an agent that is ACTIVE; a person who holds at least one active role. None: could not say
    )
    executor_allowed_actions: frozenset[str] | None = (
        None  # an agent's own profile: the actions its tools carry. None: could not say
    )
    adapter: str = "mandate-metadata/1"


@dataclass(frozen=True, slots=True)
class AgentFacts:
    """The approved metadata projection of one agent identity: an opaque id, its state, and whether each thing that makes it trustworthy holds. Nothing personal."""

    agent_ref: str
    status: str
    sponsor_active: bool | None = None  # None: the registry could not say
    expires_at: datetime | None = None  # the identity's own end, if it has one
    blueprint_approved: bool | None = None
    live_bindings: int | None = None  # live runtime bindings, including a bound API client
    attested: bool | None = None  # a verified workload attestation at the level the binding needs
    holds_live_mandates: bool = False
    adapter: str = "agent-identity/1"


@dataclass(frozen=True, slots=True)
class Finding:
    rule_id: str
    rule_version: str
    finding_code: str
    severity: str
    target_ref: str
    evidence_refs: tuple[str, ...]
    detail: tuple[tuple[str, int | str | bool], ...] = ()
    confidence: str = CONFIDENCE

    def as_dict(self) -> dict[str, Any]:
        return {
            "rule_id": self.rule_id,
            "rule_version": self.rule_version,
            "finding_code": self.finding_code,
            "severity": self.severity,
            "confidence": self.confidence,
            "target_ref": self.target_ref,
            "evidence_refs": list(self.evidence_refs),
            "detail": dict(self.detail),
        }


@dataclass(frozen=True, slots=True)
class RecordResult:
    target_ref: str
    outcome: Outcome
    findings: tuple[Finding, ...] = ()
    unknown_reasons: tuple[str, ...] = ()

    def as_dict(self) -> dict[str, Any]:
        return {
            "target_ref": self.target_ref,
            "outcome": self.outcome.value,
            "findings": [f.as_dict() for f in self.findings],
            "unknown_reasons": list(self.unknown_reasons),
        }


@dataclass(frozen=True, slots=True)
class RunResult:
    rule_set_version: str
    records: tuple[RecordResult, ...]
    result_digest: str
    blocked: tuple[
        str, ...
    ] = ()  # why the whole run is blocked (a clock it cannot trust, a rule set it does not hold)
    incomplete: tuple[
        str, ...
    ] = ()  # what the run could not read all of (more records than its limit): findings are still reported, but the run is never called complete

    @property
    def findings(self) -> tuple[Finding, ...]:
        """The findings a person should review: R-06 is an incomplete result, reported as such, never as a recommendation."""
        return tuple(f for r in self.records if r.outcome is Outcome.FINDINGS for f in r.findings)

    @property
    def unknown_count(self) -> int:
        return sum(1 for r in self.records if r.outcome is Outcome.UNKNOWN)

    @property
    def complete(self) -> bool:
        """Healthy only if every record could be judged, the clock could be trusted and nothing was left unread."""
        return not self.blocked and self.unknown_count == 0 and not self.incomplete


def canonical(value: Any) -> str:
    """One byte-exact JSON form, so a digest means the same thing everywhere."""
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=True, default=str)


def digest(value: Any) -> str:
    return "sha256:" + hashlib.sha256(canonical(value).encode("ascii")).hexdigest()


def _aware(value: object) -> bool:
    return (
        isinstance(value, datetime) and value.tzinfo is not None and value.utcoffset() is not None
    )


def _outside(assigned: frozenset[str], approved: frozenset[str]) -> int:
    """How many assigned entries the approved scope does not cover."""
    return 0 if UNRESTRICTED in approved else len(assigned - approved)


def unknown_reasons(f: MandateFacts) -> tuple[str, ...]:
    """R-06 for one record: why its metadata cannot be trusted. Empty means every rule may be applied."""
    reasons: list[str] = []
    if f.adapter not in SUPPORTED_ADAPTERS:
        reasons.append("ADAPTER_UNSUPPORTED")
    if not isinstance(f.mandate_id, str) or not f.mandate_id:
        reasons.append("TARGET_UNKNOWN")
    if f.status not in KNOWN_STATUSES:
        reasons.append("STATE_UNKNOWN")
    if not _aware(f.valid_to):
        reasons.append("VALIDITY_UNREADABLE")
    if f.assigned_actions is None or f.assigned_tools is None:
        reasons.append("SCOPE_UNREADABLE")
    if f.grant_found and (f.approved_actions is None or f.approved_tools is None):
        reasons.append("APPROVED_SCOPE_UNREADABLE")
    return tuple(reasons)


def _finding(
    rule: Rule, f: MandateFacts, detail: Iterable[tuple[str, int | str | bool]] = ()
) -> Finding:
    code, severity = FINDINGS[rule]
    refs = (f"mandate:{f.mandate_id}",) + ((f"grant:{f.grant_ref}",) if f.grant_ref else ())
    return Finding(
        rule.value, RULE_SET_VERSION, code, severity, f"mandate:{f.mandate_id}", refs, tuple(detail)
    )


def _unknown(f: MandateFacts, reasons: tuple[str, ...]) -> RecordResult:
    return RecordResult(
        f"mandate:{f.mandate_id}",
        Outcome.UNKNOWN,
        (_finding(Rule.R06, f, [("reasons", len(reasons))]),),
        reasons,
    )


def evaluate_record(
    f: MandateFacts,
    trusted_now: datetime,
    warning_window: timedelta,
    reviewer_ref: str | None = None,
) -> RecordResult:
    """R-01 to R-05 for one record, or UNKNOWN (R-06) when it cannot be judged. Findings come out in rule order."""
    reasons = unknown_reasons(f)
    if reasons:
        return _unknown(f, reasons)
    assert (
        f.valid_to is not None and f.assigned_actions is not None and f.assigned_tools is not None
    )
    found: list[Finding] = []
    remaining = f.valid_to - trusted_now
    if f.status == "ACTIVE":
        if f.valid_to < trusted_now:  # R-01
            found.append(_finding(Rule.R01, f, [("days_overdue", (trusted_now - f.valid_to).days)]))
        elif remaining <= warning_window:  # R-02: 0 <= remaining <= window
            found.append(_finding(Rule.R02, f, [("days_remaining", remaining.days)]))
    if f.status in LIVE_STATUSES:
        if f.sponsor_required and not (f.sponsor_ref and f.sponsor_active is True):  # R-03
            found.append(_finding(Rule.R03, f))
        if f.grant_found and f.approved_actions is not None and f.approved_tools is not None:
            actions = _outside(f.assigned_actions, f.approved_actions)
            tools = _outside(f.assigned_tools, f.approved_tools)
            if actions or tools:  # R-04: never "corrected" here
                found.append(
                    _finding(Rule.R04, f, [("actions_outside", actions), ("tools_outside", tools)])
                )
        if not f.grant_found:  # R-05: the policy evidence the mandate rests on cannot be found
            found.append(_finding(Rule.R05, f, [("reason", "GRANT_UNVERIFIABLE")]))
        elif not f.evidence_ref:
            found.append(_finding(Rule.R05, f, [("reason", "EVIDENCE_REFERENCE_MISSING")]))
        if f.executor_kind is not None:
            if (
                f.executor_active is not True
            ):  # R-07: nothing living stands behind the authority (never healthy when unreadable)
                found.append(_finding(Rule.R07, f, [("executor", f.executor_kind)]))
            if (  # R-08: an agent holds authority its own profile could not exercise, so the mandate is wider than the agent
                f.executor_kind == EXECUTOR_AGENT
                and f.assigned_actions is not None
                and (
                    f.executor_allowed_actions is None
                    or _outside(f.assigned_actions, f.executor_allowed_actions)
                )
            ):
                beyond = (
                    -1
                    if f.executor_allowed_actions is None
                    else _outside(f.assigned_actions, f.executor_allowed_actions)
                )
                found.append(_finding(Rule.R08, f, [("actions_beyond_agent", beyond)]))
            if (
                reviewer_ref and f.executor_ref == reviewer_ref
            ):  # R-09: the reviewer is judging authority it holds itself
                found.append(_finding(Rule.R09, f))
    return RecordResult(
        f"mandate:{f.mandate_id}", Outcome.FINDINGS if found else Outcome.CLEAN, tuple(found)
    )


def _agent_finding(
    rule: Rule, f: AgentFacts, detail: Iterable[tuple[str, int | str | bool]] = ()
) -> Finding:
    code, severity = FINDINGS[rule]
    target = f"agent:{f.agent_ref}"
    return Finding(rule.value, RULE_SET_VERSION, code, severity, target, (target,), tuple(detail))


def _unknown_agent(f: AgentFacts, reasons: tuple[str, ...]) -> RecordResult:
    return RecordResult(
        f"agent:{f.agent_ref}",
        Outcome.UNKNOWN,
        (_agent_finding(Rule.R06, f, [("reasons", len(reasons))]),),
        reasons,
    )


def evaluate_agent(f: AgentFacts, trusted_now: datetime, warning_window: timedelta) -> RecordResult:
    """R-10 to R-14 for one agent identity, or UNKNOWN (R-06) when it cannot be judged. Only an agent that can act, or is stopped but not retired, is reviewed.
    An unreadable fact is never healthy: a sponsor the registry could not read counts as not active."""
    reasons: list[str] = []
    if f.adapter not in SUPPORTED_ADAPTERS:
        reasons.append("ADAPTER_UNSUPPORTED")
    if not isinstance(f.agent_ref, str) or not f.agent_ref:
        reasons.append("TARGET_UNKNOWN")
    if f.status not in KNOWN_AGENT_STATUSES:
        reasons.append("STATE_UNKNOWN")
    if f.expires_at is not None and not _aware(f.expires_at):
        reasons.append("VALIDITY_UNREADABLE")
    if reasons:
        return _unknown_agent(f, tuple(reasons))
    target = f"agent:{f.agent_ref}"
    if f.status not in LIVE_AGENT_STATUSES:
        return RecordResult(target, Outcome.CLEAN)
    found: list[Finding] = []
    if f.sponsor_active is not True:  # R-10: nobody living answers for this agent
        found.append(_agent_finding(Rule.R10, f))
    if f.expires_at is not None:
        remaining = f.expires_at - trusted_now
        if remaining < timedelta(0):  # R-11: past its own end and still not retired
            found.append(
                _agent_finding(Rule.R11, f, [("days_overdue", (trusted_now - f.expires_at).days)])
            )
        elif f.status == "ACTIVE" and remaining <= warning_window:  # R-12
            found.append(_agent_finding(Rule.R12, f, [("days_remaining", remaining.days)]))
    if f.status == "ACTIVE":
        release_ok = f.blueprint_approved is True
        proof_ok = f.attested is True or (f.live_bindings or 0) > 0
        if not (
            release_ok and proof_ok
        ):  # R-13: acting without an approved release, or without any runtime proof of what it is
            found.append(
                _agent_finding(
                    Rule.R13, f, [("release_approved", release_ok), ("runtime_proof", proof_ok)]
                )
            )
    if (
        f.status == "SUSPENDED" and f.holds_live_mandates
    ):  # R-14: stopped, but its authority is still live
        found.append(_agent_finding(Rule.R14, f))
    return RecordResult(target, Outcome.FINDINGS if found else Outcome.CLEAN, tuple(found))


def evaluate_run(
    records: Iterable[MandateFacts],
    trusted_now: datetime,
    warning_window: timedelta = timedelta(days=DEFAULT_WARNING_WINDOW_DAYS),
    *,
    rule_set_version: str = RULE_SET_VERSION,
    reviewer_ref: str | None = None,
    agents: Iterable[AgentFacts] = (),
    incomplete: Iterable[str] = (),
) -> RunResult:
    """Apply the rule set to every record. A version this engine does not hold, or a clock it cannot read, blocks the whole run."""
    blocked: list[str] = []
    if rule_set_version != RULE_SET_VERSION:
        blocked.append("RULE_SET_UNSUPPORTED")
    if not _aware(trusted_now):
        blocked.append("CLOCK_UNTRUSTED")
    if not isinstance(warning_window, timedelta) or warning_window < timedelta(0):
        blocked.append("WINDOW_INVALID")
    ordered = sorted(records, key=lambda r: str(r.mandate_id))
    ordered_agents = sorted(agents, key=lambda a: str(a.agent_ref))
    gaps = tuple(incomplete)
    if blocked:
        results = tuple(_unknown(r, tuple(blocked)) for r in ordered) + tuple(
            _unknown_agent(a, tuple(blocked)) for a in ordered_agents
        )
    else:
        results = tuple(
            evaluate_record(r, trusted_now, warning_window, reviewer_ref) for r in ordered
        ) + tuple(evaluate_agent(a, trusted_now, warning_window) for a in ordered_agents)
    body = {
        "rule_set_version": rule_set_version,
        "blocked": blocked,
        "reviewer": reviewer_ref,
        "incomplete": list(gaps),
        "records": [r.as_dict() for r in results],
    }
    return RunResult(rule_set_version, results, digest(body), tuple(blocked), gaps)


def facts_digest(records: Iterable[MandateFacts]) -> str:
    """What was read, as a digest: the evidence keeps this and never the metadata itself."""
    rows = []
    for r in sorted(records, key=lambda r: str(r.mandate_id)):
        rows.append(
            {
                "id": r.mandate_id,
                "status": r.status,
                "valid_to": r.valid_to.isoformat() if isinstance(r.valid_to, datetime) else None,
                "assigned": sorted(r.assigned_actions) if r.assigned_actions is not None else None,
                "tools": sorted(r.assigned_tools) if r.assigned_tools is not None else None,
                "approved": sorted(r.approved_actions) if r.approved_actions is not None else None,
                "approved_tools": sorted(r.approved_tools)
                if r.approved_tools is not None
                else None,
                "grant": r.grant_ref,
                "evidence": r.evidence_ref,
                "sponsor": [r.sponsor_required, r.sponsor_ref, r.sponsor_active],
                "executor": [
                    r.executor_ref,
                    r.executor_kind,
                    r.executor_active,
                    sorted(r.executor_allowed_actions)
                    if r.executor_allowed_actions is not None
                    else None,
                ],
                "adapter": r.adapter,
            }
        )
    return digest(rows)


def agent_facts_digest(agents: Iterable[AgentFacts]) -> str:
    """What was read about agent identities, as a digest: the evidence keeps this and never the metadata itself."""
    return digest(
        [
            {
                "id": a.agent_ref,
                "status": a.status,
                "sponsor": a.sponsor_active,
                "expires": a.expires_at.isoformat() if isinstance(a.expires_at, datetime) else None,
                "release": a.blueprint_approved,
                "bindings": a.live_bindings,
                "attested": a.attested,
                "mandates": a.holds_live_mandates,
                "adapter": a.adapter,
            }
            for a in sorted(agents, key=lambda a: str(a.agent_ref))
        ]
    )


def occurrence_key(finding_key: str, occurrence: int) -> str:
    """The key of one occurrence of a finding. The first occurrence IS the finding key (so every proposal that existed before keeps its key); a recurrence gets its own."""
    return finding_key if occurrence == 1 else digest([finding_key, occurrence])


def proposal_key(tenant_id: str, target_ref: str, finding: Finding) -> str:
    """One proposal per tenant, target, rule and finding code (idempotent upsert; AT-11). The rule-set version is NOT in the key: a new version must not raise a finding a person has already seen."""
    return digest([tenant_id, target_ref, finding.rule_id, finding.finding_code])


FIXTURES = frozenset({"baseline"})


def synthetic_fixture(name: str, now: datetime) -> list[MandateFacts]:
    """Dry-run input (AT-06): invented records, never live data. Only named fixtures exist."""
    if name not in FIXTURES:
        raise KeyError(name)
    day = timedelta(days=1)
    read, none = frozenset({"read"}), frozenset[str]()

    def mandate(mandate_id: str, valid_to: datetime, **kw: Any) -> MandateFacts:
        kw.setdefault("assigned_actions", read)
        kw.setdefault("evidence_ref", "synthetic-evidence")
        return MandateFacts(
            mandate_id,
            "ACTIVE",
            valid_to,
            assigned_tools=none,
            grant_found=True,
            approved_actions=read,
            approved_tools=none,
            grant_ref="synthetic-grant",
            **kw,
        )

    return [
        mandate("synthetic-expired", now - 3 * day),
        mandate("synthetic-expiring", now + 5 * day),
        mandate(
            "synthetic-orphan",
            now + 90 * day,
            sponsor_required=True,
            sponsor_ref="synthetic-sponsor",
            sponsor_active=False,
        ),
        mandate("synthetic-wide", now + 90 * day, assigned_actions=frozenset({"read", "write"})),
        mandate("synthetic-healthy", now + 90 * day),
        mandate(
            "synthetic-idle-agent",
            now + 90 * day,
            executor_ref="synthetic-agent-a",
            executor_kind=EXECUTOR_AGENT,
            executor_active=False,
            executor_allowed_actions=read,
        ),
        mandate(
            "synthetic-wider-than-agent",
            now + 90 * day,
            executor_ref="synthetic-agent-b",
            executor_kind=EXECUTOR_AGENT,
            executor_active=True,
            executor_allowed_actions=none,
        ),
        mandate(
            "synthetic-self-review",
            now + 90 * day,
            executor_ref=SYNTHETIC_REVIEWER,
            executor_kind=EXECUTOR_AGENT,
            executor_active=True,
            executor_allowed_actions=read,
        ),
        mandate(
            "synthetic-gone-person",
            now + 90 * day,
            executor_ref="synthetic-person",
            executor_kind=EXECUTOR_PERSON,
            executor_active=False,
        ),
        mandate("synthetic-no-evidence", now + 90 * day, evidence_ref=None),
        MandateFacts("synthetic-unreadable", "ACTIVE", None, read, none, grant_found=False),
    ]


def synthetic_agents(name: str, now: datetime) -> list[AgentFacts]:
    """Dry-run input for the agent rules (AT-06): invented identities, never live data. One per rule, and one healthy."""
    if name not in FIXTURES:
        raise KeyError(name)
    day = timedelta(days=1)

    def agent(ref: str, **kw: Any) -> AgentFacts:
        base: dict[str, Any] = {
            "status": "ACTIVE",
            "sponsor_active": True,
            "blueprint_approved": True,
            "attested": True,
            "live_bindings": 1,
        }
        base.update(kw)
        return AgentFacts(agent_ref=ref, **base)

    return [
        agent("synthetic-agent-orphan", sponsor_active=False),
        agent("synthetic-agent-expired", expires_at=now - 2 * day),
        agent("synthetic-agent-expiring", expires_at=now + 5 * day),
        agent("synthetic-agent-unproven", attested=False, live_bindings=0),
        agent("synthetic-agent-stopped-holder", status="SUSPENDED", holds_live_mandates=True),
        agent("synthetic-agent-healthy", expires_at=now + 90 * day),
    ]
