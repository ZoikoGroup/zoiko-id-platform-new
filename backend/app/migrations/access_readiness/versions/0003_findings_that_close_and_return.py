"""Findings that close when the problem is fixed and come back when it returns (30 Nov 2026).

Revision ID: access_readiness_0003
Revises: access_readiness_0002
Create Date: 2026-11-30

A proposal was keyed by tenant, target, rule and finding code, and a repeat was ignored. So a finding that was dismissed or handed off and then came back was never raised again, and a
finding whose problem had been fixed stayed open until a person dismissed it. The rule that a reviewed proposal is final stays: a proposal still states what the agent found and never changes.
What changes is that a finding now has a STABLE key (`finding_key`) and an occurrence number. A recurrence is a NEW proposal (occurrence 2, 3, ...), never a reopened row, so every earlier decision stays
exactly as it was. A proposal can also end in a fourth state, RESOLVED: set by the platform, never by a person, when a complete review no longer finds the problem. Like the others it is final.
Existing proposals become occurrence 1 of their own key, so nothing is raised twice by this migration.
"""

from zid_platform.migrations import execute_script as _run

CONTRACT_APPROVED = "CR-175"  # replaces the proposal status CHECK (widened) and the proposal guard function (stricter); no data is dropped

revision = "access_readiness_0003"
down_revision = "access_readiness_0002"
branch_labels = None
depends_on = None


def upgrade() -> None:
    _run("""
        ALTER TABLE agent.access_review_proposal NO FORCE ROW LEVEL SECURITY;
        ALTER TABLE agent.access_review_proposal
            ADD COLUMN finding_key text,
            ADD COLUMN occurrence integer NOT NULL DEFAULT 1 CHECK (occurrence >= 1),
            ADD COLUMN resolved_at timestamptz,
            ADD COLUMN resolved_by_run uuid;
        UPDATE agent.access_review_proposal SET finding_key = proposal_key;
        ALTER TABLE agent.access_review_proposal ALTER COLUMN finding_key SET NOT NULL;
        ALTER TABLE agent.access_review_proposal FORCE ROW LEVEL SECURITY;
        ALTER TABLE agent.access_review_proposal DROP CONSTRAINT access_review_proposal_status_check;
        ALTER TABLE agent.access_review_proposal ADD CONSTRAINT access_review_proposal_status_check
            CHECK (status = ANY (ARRAY['OPEN', 'ASSIGNED', 'DISMISSED', 'HANDED_OFF', 'RESOLVED']));
        CREATE UNIQUE INDEX access_review_proposal_finding ON agent.access_review_proposal (tenant_id, finding_key, occurrence);

        CREATE OR REPLACE FUNCTION agent.access_review_proposal_guard() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
            IF TG_OP = 'DELETE' THEN
                RAISE EXCEPTION 'a review proposal is never deleted' USING ERRCODE = 'check_violation';
            END IF;
            IF (NEW.proposal_id, NEW.tenant_id, NEW.created_by_agent_id, NEW.run_id, NEW.run_step_id, NEW.proposal_key, NEW.target_ref, NEW.rule_id,
                NEW.rule_version, NEW.finding_code, NEW.severity, NEW.confidence, NEW.evidence_refs, NEW.created_at, NEW.finding_key, NEW.occurrence)
               IS DISTINCT FROM
               (OLD.proposal_id, OLD.tenant_id, OLD.created_by_agent_id, OLD.run_id, OLD.run_step_id, OLD.proposal_key, OLD.target_ref, OLD.rule_id,
                OLD.rule_version, OLD.finding_code, OLD.severity, OLD.confidence, OLD.evidence_refs, OLD.created_at, OLD.finding_key, OLD.occurrence) THEN
                RAISE EXCEPTION 'a proposal states what the agent found and never changes' USING ERRCODE = 'check_violation';
            END IF;
            IF OLD.status IN ('DISMISSED', 'HANDED_OFF', 'RESOLVED') AND NEW.status <> OLD.status THEN
                RAISE EXCEPTION 'a reviewed or closed proposal is final' USING ERRCODE = 'check_violation';
            END IF;
            IF NEW.status = 'RESOLVED' AND OLD.status NOT IN ('OPEN', 'ASSIGNED') THEN
                RAISE EXCEPTION 'only an open proposal can be resolved' USING ERRCODE = 'check_violation';
            END IF;
            IF (NEW.resolved_at, NEW.resolved_by_run) IS DISTINCT FROM (OLD.resolved_at, OLD.resolved_by_run) AND NEW.status <> 'RESOLVED' THEN
                RAISE EXCEPTION 'only a resolved proposal says by which run' USING ERRCODE = 'check_violation';
            END IF;
            RETURN NEW;
        END $$;
    """)


def downgrade() -> None:
    _run("""
        CREATE OR REPLACE FUNCTION agent.access_review_proposal_guard() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
            IF TG_OP = 'DELETE' THEN
                RAISE EXCEPTION 'a review proposal is never deleted' USING ERRCODE = 'check_violation';
            END IF;
            IF (NEW.proposal_id, NEW.tenant_id, NEW.created_by_agent_id, NEW.run_id, NEW.run_step_id, NEW.proposal_key, NEW.target_ref, NEW.rule_id,
                NEW.rule_version, NEW.finding_code, NEW.severity, NEW.confidence, NEW.evidence_refs, NEW.created_at)
               IS DISTINCT FROM
               (OLD.proposal_id, OLD.tenant_id, OLD.created_by_agent_id, OLD.run_id, OLD.run_step_id, OLD.proposal_key, OLD.target_ref, OLD.rule_id,
                OLD.rule_version, OLD.finding_code, OLD.severity, OLD.confidence, OLD.evidence_refs, OLD.created_at) THEN
                RAISE EXCEPTION 'a proposal states what the agent found and never changes' USING ERRCODE = 'check_violation';
            END IF;
            IF OLD.status IN ('DISMISSED', 'HANDED_OFF') AND NEW.status <> OLD.status THEN
                RAISE EXCEPTION 'a reviewed proposal is final' USING ERRCODE = 'check_violation';
            END IF;
            RETURN NEW;
        END $$;
        DROP INDEX agent.access_review_proposal_finding;
        ALTER TABLE agent.access_review_proposal DROP CONSTRAINT access_review_proposal_status_check;
        ALTER TABLE agent.access_review_proposal ADD CONSTRAINT access_review_proposal_status_check
            CHECK (status = ANY (ARRAY['OPEN', 'ASSIGNED', 'DISMISSED', 'HANDED_OFF']));
        ALTER TABLE agent.access_review_proposal DROP COLUMN finding_key, DROP COLUMN occurrence, DROP COLUMN resolved_at, DROP COLUMN resolved_by_run;
    """)
