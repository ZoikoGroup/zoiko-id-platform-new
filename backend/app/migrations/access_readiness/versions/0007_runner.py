"""A separate runner for the access readiness agent (1 Dec 2026; design: docs/specs/daara-remaining-design.md item 4).

Revision ID: access_readiness_0007
Revises: access_readiness_0006
Create Date: 2026-12-01

A run can be claimed by a runner that has no database credential and talks to the cell only over its API. The claim is recorded on the run: who holds it (`claimed_by`), until when
(`claim_deadline`, pushed forward by each heartbeat) and the short-lived credential the cell issued for the run (`claim_lease`, ids and times only, never a secret). A claim that passes its
deadline is taken back by the cell (once; the second loss fails the run visibly). `access_review_runner_facts` keeps, per run and kind, the metadata the cell served to the runner and
its digest, so the cell can recompute the runner's result from exactly what it served and refuse a result that does not match. Tenant-scoped under row-level security; no data is dropped.
"""

from zid_platform.migrations import execute_script as _run

revision = "access_readiness_0007"
down_revision = "access_readiness_0006"
branch_labels = None
depends_on = None


def upgrade() -> None:
    _run("""
        ALTER TABLE agent.access_review_run NO FORCE ROW LEVEL SECURITY;
        ALTER TABLE agent.access_review_run
            ADD COLUMN claimed_by     uuid,
            ADD COLUMN claim_deadline timestamptz,
            ADD COLUMN claim_lease    jsonb;
        CREATE INDEX access_review_run_claim ON agent.access_review_run (claim_deadline) WHERE claim_deadline IS NOT NULL;
        ALTER TABLE agent.access_review_run FORCE ROW LEVEL SECURITY;

        CREATE TABLE agent.access_review_runner_facts (
            tenant_id    uuid NOT NULL,
            run_id       uuid NOT NULL,
            kind         text NOT NULL CHECK (kind IN ('mandates', 'agents')),
            payload      jsonb NOT NULL,
            facts_digest text NOT NULL CHECK (facts_digest ~ '^sha256:[0-9a-f]{64}$'),
            more         boolean NOT NULL DEFAULT false,
            created_at   timestamptz NOT NULL DEFAULT now(),
            PRIMARY KEY (run_id, kind),
            FOREIGN KEY (tenant_id, run_id) REFERENCES agent.access_review_run (tenant_id, run_id)
        );
        ALTER TABLE agent.access_review_runner_facts ENABLE ROW LEVEL SECURITY;
        ALTER TABLE agent.access_review_runner_facts FORCE ROW LEVEL SECURITY;
        CREATE POLICY tenant_isolation ON agent.access_review_runner_facts
            USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
            WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
    """)


def downgrade() -> None:
    _run("""
        DROP TABLE agent.access_review_runner_facts;
        ALTER TABLE agent.access_review_run NO FORCE ROW LEVEL SECURITY;
        DROP INDEX agent.access_review_run_claim;
        ALTER TABLE agent.access_review_run DROP COLUMN claimed_by, DROP COLUMN claim_deadline, DROP COLUMN claim_lease;
        ALTER TABLE agent.access_review_run FORCE ROW LEVEL SECURITY;
    """)
