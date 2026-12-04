"""Password credential: the fallback sign-in with a confirmed email and a password.

Revision ID: authentication_0006
Revises: authentication_0005
Create Date: 2026-12-03

ZID-AUTH-001 §15, §28: a password is never phishing-resistant, so a session it starts is AAL-Z1 with amr `pwd`, and every action that needs
more asks for a passkey step-up. It exists so a person who has lost their passkey can still get in and add a new one.
- authn.password_credential: one row per principal. Only a salted scrypt hash is kept, never the password. The sign-in email is not stored
  here: it is the person's own confirmed security address (platform.email_contact), which only becomes a contact after they open the
  single-use link sent to it, so a password can never be attached to an address the person does not control.
- The hash is NULL when the person removed their password (the runtime role cannot delete rows); nothing of the old hash is kept.
- failed_attempts / locked_until: five wrong passwords in a row lock this sign-in for fifteen minutes (shared by every cell node).
"""

from zid_platform.migrations import execute_script as _run

revision = "authentication_0006"
down_revision = "authentication_0005"
branch_labels = None
depends_on = None


def upgrade() -> None:
    _run("""
        CREATE TABLE authn.password_credential (
            tenant_id        uuid NOT NULL,
            principal_id     uuid NOT NULL,
            password_hash    text CHECK (password_hash IS NULL OR char_length(password_hash) BETWEEN 40 AND 512),
            failed_attempts  integer NOT NULL DEFAULT 0 CHECK (failed_attempts >= 0),
            locked_until     timestamptz,
            created_at       timestamptz NOT NULL DEFAULT now(),
            updated_at       timestamptz NOT NULL DEFAULT now(),
            PRIMARY KEY (tenant_id, principal_id)
        );
        ALTER TABLE authn.password_credential ENABLE ROW LEVEL SECURITY;
        ALTER TABLE authn.password_credential FORCE ROW LEVEL SECURITY;
        CREATE POLICY tenant_isolation ON authn.password_credential
            USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
            WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
    """)


def downgrade() -> None:
    _run("DROP TABLE authn.password_credential;")
