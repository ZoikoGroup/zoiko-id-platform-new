"""Unlimited identity verification for a company an operator chooses (CR-210).

Revision ID: verify_api_0031
Revises: verify_api_0030
Create Date: 2026-12-28

While a row is in force the company is not charged for identity verification: the monthly settlement skips it and it needs no paid plan to open production. Nothing about how a person is verified changes. A row
is never deleted: taking the access away stamps who, when and why.
"""

from zid_platform.migrations import execute_script as _run

revision = "verify_api_0031"
down_revision = "verify_api_0030"
branch_labels = None
depends_on = None

TENANT = "tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid"
OPERATOR = "current_setting('app.verify_api_scope', true) = 'operator'"


def upgrade() -> None:
    _run(f"""
        CREATE TABLE verify.unlimited_access (
            access_id      uuid PRIMARY KEY,
            tenant_id      uuid NOT NULL,
            reason         text NOT NULL CHECK (char_length(reason) BETWEEN 10 AND 500),
            alert_monthly  integer CHECK (alert_monthly > 0),
            granted_by     uuid NOT NULL,
            granted_at     timestamptz NOT NULL,
            expires_at     timestamptz NOT NULL,
            revoked_by     uuid,
            revoked_at     timestamptz,
            revoke_reason  text,
            CHECK (expires_at > granted_at),
            CHECK ((revoked_at IS NULL) = (revoked_by IS NULL))
        );
        CREATE UNIQUE INDEX unlimited_access_one_open ON verify.unlimited_access (tenant_id) WHERE revoked_at IS NULL;
        CREATE INDEX unlimited_access_by_tenant ON verify.unlimited_access (tenant_id, granted_at DESC);
        ALTER TABLE verify.unlimited_access ENABLE ROW LEVEL SECURITY;
        ALTER TABLE verify.unlimited_access FORCE ROW LEVEL SECURITY;
        CREATE POLICY tenant_isolation ON verify.unlimited_access USING ({TENANT}) WITH CHECK ({TENANT});
        CREATE POLICY verify_api_operator ON verify.unlimited_access USING ({OPERATOR}) WITH CHECK ({OPERATOR});
    """)


def downgrade() -> None:
    _run("""
        DROP TABLE verify.unlimited_access;
    """)
