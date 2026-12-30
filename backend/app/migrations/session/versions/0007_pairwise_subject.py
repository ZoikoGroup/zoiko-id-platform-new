"""SSO: a different user id and session id for each app.

Revision ID: session_0007
Revises: session_0006
Create Date: 2026-12-30

CR-214 (SSO step A3).
- authn.oauth_client.subject_type: what `sub` an app receives. Stored per app, so no existing app's ids ever
  change; `sector_id` groups apps that may share ids (null: the app is its own sector).
- authn.pairwise_subject: the random id of one person in one sector. Unique in a tenant, so it maps back.
  Never purged: it is the person's account name in that app.
- authn.client_session: the `sid` one app knows one identity session by (needed again at sign-out).
"""

from zid_platform.migrations import execute_script as _run

revision = "session_0007"
down_revision = "session_0006"
branch_labels = None
depends_on = None

TENANT_TABLES = ("pairwise_subject", "client_session")


def upgrade() -> None:
    _run("""
        ALTER TABLE authn.oauth_client
            ADD COLUMN subject_type text NOT NULL DEFAULT 'public'
                CHECK (subject_type IN ('public', 'pairwise')),
            ADD COLUMN sector_id text;

        CREATE TABLE authn.pairwise_subject (
            tenant_id      uuid NOT NULL,
            sector         text NOT NULL,
            principal_id   uuid NOT NULL,
            subject        text NOT NULL,
            created_at     timestamptz NOT NULL DEFAULT now(),
            PRIMARY KEY (tenant_id, sector, principal_id),
            UNIQUE (tenant_id, subject)
        );

        CREATE TABLE authn.client_session (
            tenant_id      uuid NOT NULL,
            session_id     uuid NOT NULL,
            client_id      text NOT NULL,
            sid            text NOT NULL,
            expires_at     timestamptz NOT NULL,
            PRIMARY KEY (tenant_id, session_id, client_id),
            UNIQUE (tenant_id, sid)
        );
    """)
    for table in TENANT_TABLES:
        _run(f"""
            ALTER TABLE authn.{table} ENABLE ROW LEVEL SECURITY;
            ALTER TABLE authn.{table} FORCE ROW LEVEL SECURITY;
            CREATE POLICY tenant_isolation ON authn.{table}
                USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
                WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
        """)


def downgrade() -> None:
    _run("""
        DROP TABLE authn.client_session;
        DROP TABLE authn.pairwise_subject;
        ALTER TABLE authn.oauth_client DROP COLUMN subject_type, DROP COLUMN sector_id;
    """)
