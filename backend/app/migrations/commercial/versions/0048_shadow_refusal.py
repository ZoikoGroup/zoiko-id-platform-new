"""What shadow mode would have refused, kept so that turning enforcement on is not a guess (docs/specs/plan-enforcement-design.md, PE-1).

Revision ID: commercial_0048
Revises: commercial_0047
Create Date: 2026-12-14

- commercial.shadow_refusal: one row per company, kind and item. A company writes and reads only its own rows; the operator plane reads every company's through `operator_scope`.
"""

from zid_platform.migrations import execute_script as _run

revision = "commercial_0048"
down_revision = "commercial_0047"
branch_labels = None
depends_on = None


def upgrade() -> None:
    _run("""
        CREATE TABLE commercial.shadow_refusal (
            tenant_id  uuid NOT NULL,
            kind       text NOT NULL CHECK (kind IN ('FEATURE', 'CAPABILITY', 'PRODUCTION_APPLICATIONS')),
            item       text NOT NULL CHECK (char_length(item) BETWEEN 1 AND 120),
            plan_code  text NOT NULL,
            reason     text NOT NULL,
            first_seen timestamptz NOT NULL DEFAULT now(),
            last_seen  timestamptz NOT NULL DEFAULT now(),
            times      bigint NOT NULL DEFAULT 1,
            PRIMARY KEY (tenant_id, kind, item)
        );
        ALTER TABLE commercial.shadow_refusal ENABLE ROW LEVEL SECURITY;
        ALTER TABLE commercial.shadow_refusal FORCE ROW LEVEL SECURITY;
        CREATE POLICY tenant_isolation ON commercial.shadow_refusal
            USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
            WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
        CREATE POLICY operator_scope ON commercial.shadow_refusal FOR SELECT
            USING (current_setting('app.commercial_scope', true) = 'operator');
    """)


def downgrade() -> None:
    _run("DROP TABLE commercial.shadow_refusal;")
