/** Every event type an address may subscribe to, copied from the cell's allowlist (webhook/domain/webhooks.py SUBSCRIBABLE). A test keeps it in step. */
export const ALL_EVENTS: [string, string][] = [
  [
    "com.zoiko.id.principal.security_revision.changed.v1",
    "Security-critical principal state"
  ],
  [
    "com.zoiko.id.organization.status_changed.v1",
    "Organization status change"
  ],
  [
    "com.zoiko.id.authority_root.activated.v1",
    "Authority root activated"
  ],
  [
    "com.zoiko.id.authority_root.stale.v1",
    "Authority root became stale"
  ],
  [
    "com.zoiko.id.authority_root.revoked.v1",
    "Authority root revoked"
  ],
  [
    "com.zoiko.id.relationship.edge.changed.v1",
    "Relationship added, ended or superseded"
  ],
  [
    "com.zoiko.id.authority.grant.activated.v1",
    "Authority grant active"
  ],
  [
    "com.zoiko.id.authority.grant.revoked.v1",
    "Authority grant revoked"
  ],
  [
    "com.zoiko.id.mandate.created.v1",
    "Mandate created"
  ],
  [
    "com.zoiko.id.mandate.reservation.created.v1",
    "Consumable reservation"
  ],
  [
    "com.zoiko.id.mandate.reservation.committed.v1",
    "Reservation committed"
  ],
  [
    "com.zoiko.id.mandate.revoked.v1",
    "Mandate revoked"
  ],
  [
    "com.zoiko.id.verification.completed.v1",
    "Verification final"
  ],
  [
    "com.zoiko.id.eligibility.recomputed.v1",
    "A person's eligibility or engagement decision changed from the previous one"
  ],
  [
    "com.zoiko.id.property.authority_changed.v1",
    "The authority answer for a property and host changed from the previous check"
  ],
  [
    "com.zoiko.id.provider.entitlement_revoked.v1",
    "A provider entitlement was revoked and the path it enabled is closed"
  ],
  [
    "com.zoiko.id.privacy.review.decided.v1",
    "An appeal or human review of an automated decision was decided by an independent person"
  ],
  [
    "com.zoiko.id.assurance.case.expired.v1",
    "A UAT case's independent PASS no longer counts because an input it was pinned to changed"
  ],
  [
    "com.zoiko.id.assurance.release.decided.v1",
    "A release role signed a decision and the release candidate's status was recomputed"
  ],
  [
    "com.zoiko.id.assurance.release.rolled_back.v1",
    "A release scope was disabled by a release role holder"
  ],
  [
    "com.zoiko.id.assurance.evidence.tampered.v1",
    "Signed UAT evidence failed verification and the releases built on it were locked"
  ],
  [
    "com.zoiko.id.evidence.retention_action.v1",
    "Uploaded evidence was deleted or expired and its bytes erased"
  ],
  [
    "com.zoiko.id.verification.idv.case_decided.v1",
    "An identity proofing case reached a decision (case id, decision, reason codes, the signal states and what may be asserted, policy version; no document or person data)"
  ],
  [
    "com.zoiko.id.verification.session.finalized.v1",
    "A hosted verification session the person submitted reached a final state (state, outcome, decision version, decision digest; fetch the decision for the result)"
  ],
  [
    "com.zoiko.id.verification.session.review_required.v1",
    "A hosted verification session the person submitted needs a reviewer (state, decision version; no reason detail)"
  ],
  [
    "com.zoiko.id.kyb.claim.finalized.v1",
    "A company claim (existence, ownership, people or authority) was finalized by a second person (claim, state, reason codes)"
  ],
  [
    "com.zoiko.id.authority.credential.status_changed.v1",
    "An authority credential was issued, suspended or revoked (credential id and status only)"
  ],
  [
    "com.zoiko.id.authority.mandate.activated.v1",
    "A representative's mandate became usable (mandate id, terms hash; no person data)"
  ],
  [
    "com.zoiko.id.authority.mandate.revoked.v1",
    "A representative's mandate was revoked; uses resting on it are refused from now (mandate id, reason code)"
  ],
  [
    "com.zoiko.id.kyb.ownership.updated.v1",
    "A new version of the company's ownership graph was recorded (counts and hash only; no people)"
  ],
  [
    "com.zoiko.id.kyb.source.coverage_degraded.v1",
    "A company source stopped answering: coverage is unknown (never a negative finding)"
  ],
  [
    "com.zoiko.id.organization.kyb.assertion_issued.v1",
    "A company reached a verification grade it did not hold (grade, claims gained, next check; no company data)"
  ],
  [
    "com.zoiko.id.organization.kyb.assertion_revoked.v1",
    "Claims a company held are no longer proven (grade now, claims revoked, reason codes; no company data)"
  ],
  [
    "com.zoiko.id.verification.case.completed.v1",
    "A verification case finished: each check has its own outcome"
  ],
  [
    "com.zoiko.id.screening.case.outcome_changed.v1",
    "A screening case moved between in review and complete (case id, market, outcome, revision; no name, list, candidate or reason: fetch the case for the calibrated status)"
  ],
  [
    "com.zoiko.id.verification.api.session_decided.v1",
    "A verification started through your Verify API application got a decision (session id, outcome, checks passed or failed, reason codes, decision version and the one it replaces; no document, photograph or score)"
  ],
  [
    "com.zoiko.id.verification.api.session_closed.v1",
    "A verification started through your Verify API application ended without a decision: canceled or ran out of time"
  ],
  [
    "com.zoiko.id.verification.api.session_progress.v1",
    "A person moved forward in a verification started through your Verify API application: opened the link, started the capture, submitted, or was asked to retake (session id, status; no decision)"
  ],
  [
    "com.zoiko.id.credential.status.changed.v1",
    "Credential status update"
  ],
  [
    "com.zoiko.id.credential.status_changed.v1",
    "Credential claim status changed (a source revoked, suspended or expired a checked claim)"
  ],
  [
    "com.zoiko.id.privacy.consent.withdrawn.v1",
    "Consent withdrawn"
  ],
  [
    "com.zoiko.id.policy.release.changed.v1",
    "Policy release drafted, reviewed or published"
  ]
];
