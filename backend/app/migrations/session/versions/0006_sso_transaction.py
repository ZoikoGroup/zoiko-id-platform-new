"""SSO: the parked authorization of a person who has to sign in first, and the names shown for an app.

Revision ID: session_0006
Revises: session_0005
Create Date: 2026-12-30

CR-214 (SSO step A1).
- authn.sso_transaction: a validated authorization request of a third-party app, waiting for the person to sign
  in. It knows no person yet; single use, <= 10 min, found by the hash of its reference.
- authn.oauth_client.display_name / publisher_name: what the sign-in pages call the app and who publishes it.
"""

from zid_platform.migrations import execute_script as _run

revision = "session_0006"
down_revision = "session_0005"
branch_labels = None
depends_on = None


def upgrade() -> None:
    _run("""
        ALTER TABLE authn.oauth_client ADD COLUMN display_name text, ADD COLUMN publisher_name text;

        CREATE TABLE authn.sso_transaction (
            request_hash   bytea PRIMARY KEY CHECK (octet_length(request_hash) = 32),
            tenant_id      uuid NOT NULL,
            client_id      text NOT NULL,
            params         jsonb NOT NULL,
            pushed         boolean NOT NULL DEFAULT false,
            created_at     timestamptz NOT NULL,
            expires_at     timestamptz NOT NULL,
            used_at        timestamptz,
            CHECK (expires_at <= created_at + interval '10 minutes')
        );
        ALTER TABLE authn.sso_transaction ENABLE ROW LEVEL SECURITY;
        ALTER TABLE authn.sso_transaction FORCE ROW LEVEL SECURITY;
        CREATE POLICY tenant_isolation ON authn.sso_transaction
            USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
            WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
    """)


def downgrade() -> None:
    _run("""
        DROP TABLE authn.sso_transaction;
        ALTER TABLE authn.oauth_client DROP COLUMN display_name, DROP COLUMN publisher_name;
    """)
