"""Operator login: the Operator Console's own email and password, editable by the operator.

Revision ID: authentication_0007
Revises: authentication_0006
Create Date: 2026-12-14

Until now an operator's sign-in email and password hash existed only in deployment configuration (ZID_OPERATOR_EMAIL /
ZID_OPERATOR_PASSWORD, ZID_OPERATOR_PASSWORD_LOGINS, ZID_OPERATOR_LOGINS_FILE), read once at start-up, so nothing an operator
did on a profile page could last. authn.operator_login holds the login an operator has set for themself.
- One row per operator principal: the sign-in email and a salted scrypt hash. Never the password.
- A row for a principal replaces that principal's configured login: the configured email and password stop working
  once the operator has set their own, and a restart does not bring them back.
- The email is unique inside the operator tenant (case-insensitive).
"""

from zid_platform.migrations import execute_script as _run

revision = "authentication_0007"
down_revision = "authentication_0006"
branch_labels = None
depends_on = None


def upgrade() -> None:
    _run("""
        CREATE TABLE authn.operator_login (
            tenant_id      uuid NOT NULL,
            principal_id   uuid NOT NULL,
            email          text NOT NULL CHECK (char_length(email) BETWEEN 3 AND 254 AND email = lower(email)),
            password_hash  text NOT NULL CHECK (char_length(password_hash) BETWEEN 40 AND 512),
            created_at     timestamptz NOT NULL DEFAULT now(),
            updated_at     timestamptz NOT NULL DEFAULT now(),
            PRIMARY KEY (tenant_id, principal_id)
        );
        CREATE UNIQUE INDEX operator_login_email_key ON authn.operator_login (tenant_id, email);
        ALTER TABLE authn.operator_login ENABLE ROW LEVEL SECURITY;
        ALTER TABLE authn.operator_login FORCE ROW LEVEL SECURITY;
        CREATE POLICY tenant_isolation ON authn.operator_login
            USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
            WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
    """)


def downgrade() -> None:
    _run("DROP TABLE authn.operator_login;")
