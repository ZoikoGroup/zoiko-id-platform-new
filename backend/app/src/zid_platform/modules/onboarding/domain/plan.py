"""Onboarding plan, shadow evaluation, progressive enforcement and the overlay verdict
(ZID-OVERLAY-001 §12-13, §17-20, §29; OVL-16..22; G-W4).

Pure rules, no I/O.

- A plan is versioned: a new version supersedes, an approved version is never edited (§17).
- Shadow (§18, as changed by CR-200): read only. The decision is returned as EVALUATE_ONLY and
  the incumbent still decides; nothing is compared or collected, and there are no exit criteria.
- Pilot (§19): enforcement only inside explicit stage scopes (applications, actions, risk ceiling,
  population); R3 is never enabled by R0/R1 pilot results, only by a stage that names it.
- The overlay verdict (§12): a PEP that cannot enforce an obligation, or an R2/R3 request without
  the context its PEP profile requires, gets DENY; outside an enforcing scope the decision is
  returned as EVALUATE_ONLY (the incumbent still decides); SUSPENDED tenants get DENY.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from enum import StrEnum
from typing import Any

from zid_platform.modules.onboarding.domain.gates import OnboardingError

# Obligations the platform fulfils itself (the receipt is written by Zoiko, not the PEP).
PLATFORM_FULFILLED = frozenset({"DECISION_RECEIPT"})


class PlanStatus(StrEnum):
    DRAFT = "DRAFT"
    APPROVED = "APPROVED"
    SUPERSEDED = "SUPERSEDED"


class StageStatus(StrEnum):
    PLANNED = "PLANNED"
    ACTIVE = "ACTIVE"
    ROLLED_BACK = "ROLLED_BACK"
    COMPLETED = "COMPLETED"


class Enforcement(StrEnum):
    ENFORCE = "ENFORCE"
    EVALUATE_ONLY = "EVALUATE_ONLY"


@dataclass(frozen=True, slots=True)
class Scope:
    applications: frozenset[str]  # empty = every registered application
    actions: frozenset[str]  # empty = every action up to max_risk
    max_risk: int  # 0..3
    principals: frozenset[str]  # empty = the whole population of those applications

    @staticmethod
    def parse(raw: Mapping[str, Any]) -> Scope:
        risk = int(raw.get("max_risk", 1))
        if not 0 <= risk <= 3:
            raise OnboardingError("VALIDATION_FAILED", "max_risk is 0..3")
        return Scope(
            frozenset(str(a) for a in raw.get("applications") or ()),
            frozenset(str(a) for a in raw.get("actions") or ()),
            risk,
            frozenset(str(p) for p in raw.get("principals") or ()),
        )

    def view(self) -> dict[str, Any]:
        return {
            "applications": sorted(self.applications),
            "actions": sorted(self.actions),
            "max_risk": self.max_risk,
            "principals": sorted(self.principals),
        }

    def covers(self, *, application_id: str | None, action: str, risk: int, subject: str) -> bool:
        return (
            risk <= self.max_risk
            and (not self.applications or application_id in self.applications)
            and (not self.actions or action in self.actions)
            and (not self.principals or subject in self.principals)
        )


@dataclass(frozen=True, slots=True)
class Verdict:
    enforcement: Enforcement
    allow: bool  # what the PEP must do when ENFORCE
    reason_codes: tuple[str, ...]


def overlay_verdict(
    *,
    tenant_status: str | None,
    decision_allow: bool,
    risk: int,
    obligations: Iterable[str],
    supported_obligations: frozenset[str] | None,  # None: no registered PEP profile
    required_context: frozenset[str],
    present_context: frozenset[str],
    in_enforcing_scope: bool,
) -> Verdict:
    reasons: list[str] = []
    allow = decision_allow
    if tenant_status in ("SUSPENDED", "CLOSED"):
        return Verdict(Enforcement.ENFORCE, False, ("TENANT_SUSPENDED",))
    if supported_obligations is not None:
        unsupported = {o.upper() for o in obligations} - supported_obligations - PLATFORM_FULFILLED
        if allow and unsupported:  # OVL-17: an obligation the PEP can't enforce means DENY
            allow = False
            reasons.append("PEP_OBLIGATION_UNSUPPORTED")
    missing = required_context - present_context
    if allow and risk >= 2 and missing:
        allow = False
        reasons.append("PEP_CONTEXT_INCOMPLETE")
    if tenant_status in ("SHADOW",) or (tenant_status == "PILOT" and not in_enforcing_scope):
        return Verdict(Enforcement.EVALUATE_ONLY, allow, tuple(reasons))
    if tenant_status in (
        "DRAFT",
        "ORGANIZATION_VERIFYING",
        "CONFIGURING",
        "BLOCKED",
        "INTEGRATING",
    ):
        return Verdict(Enforcement.EVALUATE_ONLY, allow, (*reasons, "TENANT_NOT_ENFORCING"))
    return Verdict(Enforcement.ENFORCE, allow, tuple(reasons))
