"""Limits on how much the access readiness agent may do (1 Dec 2026; design: docs/specs/daara-remaining-design.md item 3).

Revision ID: access_readiness_0004
Revises: access_readiness_0003
Create Date: 2026-12-01

One row per company: the company's own limits on runs a day, runs a month, records a run, proposals a run and proposals waiting for a person. A NULL column means no limit
on that dimension, so a company that has set nothing behaves exactly as before. The counters are not stored: runs and open proposals are counted from the run and proposal
tables themselves, so a crash can never leave capacity leaked. Tenant-scoped under row-level security.
"""

from zid_platform.migrations import execute_script as _run

revision = "access_readiness_0004"
down_revision = "access_readiness_0003"
branch_labels = None
depends_on = None


def upgrade() -> None:
    _run("""
        CREATE TABLE agent.access_review_limits (
            tenant_id          uuid PRIMARY KEY,
            runs_per_day       integer CHECK (runs_per_day BETWEEN 1 AND 1000),
            runs_per_month     integer CHECK (runs_per_month BETWEEN 1 AND 10000),
            records_per_run    integer CHECK (records_per_run BETWEEN 1 AND 500),
            proposals_per_run  integer CHECK (proposals_per_run BETWEEN 1 AND 500),
            open_proposals     integer CHECK (open_proposals BETWEEN 1 AND 100000),
            cost_units_per_month integer CHECK (cost_units_per_month >= 0),
            revision           integer NOT NULL DEFAULT 1 CHECK (revision >= 1),
            updated_by         uuid NOT NULL,
            updated_at         timestamptz NOT NULL DEFAULT now()
        );
        ALTER TABLE agent.access_review_limits ENABLE ROW LEVEL SECURITY;
        ALTER TABLE agent.access_review_limits FORCE ROW LEVEL SECURITY;
        CREATE POLICY tenant_isolation ON agent.access_review_limits
            USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
            WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
    """)


def downgrade() -> None:
    _run("""
        DROP TABLE agent.access_review_limits;
    """)
