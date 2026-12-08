"""A person started an agent on a tool: who, which agent, which tool, which signed action.

Revision ID: machine_0018
Revises: machine_0017
Create Date: 2026-12-03

The tool action (machine_0016) says what the AGENT did. This row says which PERSON asked the agent to do it, so a run from the console is attributable to both. Tenant-scoped under row-level security.
"""

from zid_platform.migrations import execute_script as _run

revision = "machine_0018"
down_revision = "machine_0017"
branch_labels = None
depends_on = None


def upgrade() -> None:
    _run("""
        CREATE TABLE agent.tool_run (
            run_id      uuid PRIMARY KEY,
            tenant_id   uuid NOT NULL,
            agent_id    uuid NOT NULL,
            tool_id     text NOT NULL,
            action_id   uuid NOT NULL UNIQUE,
            started_by  uuid NOT NULL,
            outcome     text NOT NULL CHECK (outcome IN ('EXECUTED', 'FAILED')),
            created_at  timestamptz NOT NULL DEFAULT now()
        );
        CREATE INDEX tool_run_tenant ON agent.tool_run (tenant_id, created_at DESC);
        ALTER TABLE agent.tool_run ENABLE ROW LEVEL SECURITY;
        ALTER TABLE agent.tool_run FORCE ROW LEVEL SECURITY;
        CREATE POLICY tenant_isolation ON agent.tool_run
            USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
            WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
    """)


def downgrade() -> None:
    _run("DROP TABLE agent.tool_run;")
