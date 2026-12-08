"""The risk summary of a verification, stored with the rules version it was made under (CR-197).

Revision ID: verify_api_0027
Revises: verify_api_0026
Create Date: 2026-12-07
"""

from zid_platform.migrations import execute_script as _run

revision = "verify_api_0027"
down_revision = "verify_api_0026"
branch_labels = None
depends_on = None

TENANT = "tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid"


def upgrade() -> None:
    _run(f"""
        CREATE TABLE verify.api_session_risk (
            session_id     text NOT NULL REFERENCES verify.api_session (session_id),
            decision_id    text NOT NULL,
            tenant_id      uuid NOT NULL,
            rules_version  text NOT NULL,
            level          text NOT NULL CHECK (level IN ('LOW', 'MEDIUM', 'HIGH', 'NOT_ENOUGH_SIGNALS')),
            reasons        jsonb NOT NULL,
            created_at     timestamptz NOT NULL DEFAULT now(),
            PRIMARY KEY (session_id, decision_id)
        );
        ALTER TABLE verify.api_session_risk ENABLE ROW LEVEL SECURITY;
        ALTER TABLE verify.api_session_risk FORCE ROW LEVEL SECURITY;
        CREATE POLICY tenant_isolation ON verify.api_session_risk USING ({TENANT}) WITH CHECK ({TENANT});
    """)


def downgrade() -> None:
    _run("""
        DROP TABLE verify.api_session_risk;
    """)
