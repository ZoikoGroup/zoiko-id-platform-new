"""Schedules for the access readiness agent (1 Dec 2026; design: docs/specs/daara-remaining-design.md item 2).

Revision ID: access_readiness_0005
Revises: access_readiness_0004
Create Date: 2026-12-01

A setup gets a `schedule` (`none` by default). It is part of the scope digest, so a schedule only runs under an approval of that exact digest. A run may now have mode `scheduled`
(the CHECK is widened) and records the slot it was for. The state table keeps, per setup, when the next slot is due, the last slot started, a count of consecutive failed scheduled
runs and why a schedule is paused. Tenant-scoped under row-level security; no data is dropped.
"""

from zid_platform.migrations import execute_script as _run

revision = "access_readiness_0005"
down_revision = "access_readiness_0004"
branch_labels = None
depends_on = None


def upgrade() -> None:
    _run("""
        ALTER TABLE agent.access_review_setup NO FORCE ROW LEVEL SECURITY;
        ALTER TABLE agent.access_review_setup ADD COLUMN schedule text NOT NULL DEFAULT 'none';
        ALTER TABLE agent.access_review_setup FORCE ROW LEVEL SECURITY;
        ALTER TABLE agent.access_review_run NO FORCE ROW LEVEL SECURITY;
        ALTER TABLE agent.access_review_run ADD COLUMN scheduled_for timestamptz;
        ALTER TABLE agent.access_review_run DROP CONSTRAINT access_review_run_mode_check;
        ALTER TABLE agent.access_review_run ADD CONSTRAINT access_review_run_mode_check CHECK (mode IN ('manual', 'scheduled'));
        ALTER TABLE agent.access_review_run FORCE ROW LEVEL SECURITY;

        CREATE TABLE agent.access_review_schedule_state (
            tenant_id            uuid NOT NULL,
            setup_id             uuid PRIMARY KEY,
            next_due             timestamptz NOT NULL,
            last_slot            timestamptz,
            last_run_id          uuid,
            consecutive_failures integer NOT NULL DEFAULT 0 CHECK (consecutive_failures >= 0),
            paused_reason        text,
            resumed_at           timestamptz,
            updated_at           timestamptz NOT NULL DEFAULT now(),
            FOREIGN KEY (tenant_id, setup_id) REFERENCES agent.access_review_setup (tenant_id, setup_id)
        );
        CREATE INDEX access_review_schedule_due ON agent.access_review_schedule_state (next_due) WHERE paused_reason IS NULL;
        ALTER TABLE agent.access_review_schedule_state ENABLE ROW LEVEL SECURITY;
        ALTER TABLE agent.access_review_schedule_state FORCE ROW LEVEL SECURITY;
        CREATE POLICY tenant_isolation ON agent.access_review_schedule_state
            USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
            WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
    """)


def downgrade() -> None:
    _run("""
        DROP TABLE agent.access_review_schedule_state;
        ALTER TABLE agent.access_review_run NO FORCE ROW LEVEL SECURITY;
        ALTER TABLE agent.access_review_run DROP CONSTRAINT access_review_run_mode_check;
        ALTER TABLE agent.access_review_run ADD CONSTRAINT access_review_run_mode_check CHECK (mode = 'manual');
        ALTER TABLE agent.access_review_run DROP COLUMN scheduled_for;
        ALTER TABLE agent.access_review_run FORCE ROW LEVEL SECURITY;
        ALTER TABLE agent.access_review_setup NO FORCE ROW LEVEL SECURITY;
        ALTER TABLE agent.access_review_setup DROP COLUMN schedule;
        ALTER TABLE agent.access_review_setup FORCE ROW LEVEL SECURITY;
    """)
