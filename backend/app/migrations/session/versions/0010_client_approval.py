"""SSO: production approval of partner apps, and the record of staff suspending them.

Revision ID: session_0010
Revises: session_0009
Create Date: 2027-01-02

CR-214 (SSO step C6).
- authn.oauth_client_approval: where one app stands. No row means NOT_SUBMITTED, so no existing app changes.
- authn.oauth_client_decision: one row per submit, approve, reject, suspend and reinstate.
- A Zoiko reviewer lists waiting submissions across tenants with a SELECT-only policy that holds only while
  `app.sso_reviewer` is set to 'on' inside one transaction (as organization_0020 does for company checks).
"""

from zid_platform.migrations import execute_script as _run

revision = "session_0010"
down_revision = "session_0009"
branch_labels = None
depends_on = None

TENANT_TABLES = ("oauth_client_approval", "oauth_client_decision")


def upgrade() -> None:
    _run("""
        CREATE TABLE authn.oauth_client_approval (
            tenant_id      uuid NOT NULL,
            client_id      text NOT NULL,
            status         text NOT NULL CHECK (status IN ('SUBMITTED', 'APPROVED', 'REJECTED')),
            evidence       jsonb NOT NULL,
            version        integer NOT NULL DEFAULT 1,
            submitted_by   uuid NOT NULL,
            submitted_at   timestamptz NOT NULL,
            reviewed_by    uuid,
            decided_at     timestamptz,
            reason         text,
            PRIMARY KEY (tenant_id, client_id)
        );

        CREATE TABLE authn.oauth_client_decision (
            tenant_id      uuid NOT NULL,
            decision_id    uuid NOT NULL,
            client_id      text NOT NULL,
            action         text NOT NULL CHECK (action IN ('submit', 'approve', 'reject', 'suspend', 'reinstate')),
            actor_id       uuid NOT NULL,
            reason         text,
            evidence       jsonb,
            decided_at     timestamptz NOT NULL,
            PRIMARY KEY (tenant_id, decision_id)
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
    _run(
        "CREATE POLICY reviewer_read ON authn.oauth_client_approval FOR SELECT "
        "USING (current_setting('app.sso_reviewer', true) = 'on');"
    )


def downgrade() -> None:
    _run("""
        DROP TABLE authn.oauth_client_decision;
        DROP TABLE authn.oauth_client_approval;
    """)
