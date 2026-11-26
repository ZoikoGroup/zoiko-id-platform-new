"""Zoiko iD Pass status events (ZID-CP-WF11 05.10 items 1 and 4, PASS-08).

Revision ID: credential_0021
Revises: credential_0020
Create Date: 2026-11-26

pass_status_event: each holder request (suspend, reissue, local deletion notice) and each issuer-side status change the dependency sweep makes,
with its reason class and actor. The public status list carries only the bit; the reason stays here. Never changes. Tenant-scoped.
"""

from zid_platform.migrations import execute_script as _run

revision = "credential_0021"
down_revision = "credential_0020"
branch_labels = None
depends_on = None

RULE = "(tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)"


def upgrade() -> None:
    _run(f"""
        CREATE TABLE cred.pass_status_event (
            event_id       uuid PRIMARY KEY,
            tenant_id      uuid NOT NULL,
            credential_id  uuid NOT NULL REFERENCES cred.credential_record (credential_id),
            kind           text NOT NULL CHECK (kind IN ('HOLDER_REQUEST_SUSPEND', 'HOLDER_REQUEST_REISSUE', 'HOLDER_DELETED_LOCAL', 'SOURCE_CHANGED_SUSPEND')),
            actor          text NOT NULL,
            created_at     timestamptz NOT NULL
        );
        CREATE INDEX pass_status_event_credential ON cred.pass_status_event (credential_id, created_at);
        CREATE FUNCTION cred.pass_status_event_guard() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
            RAISE EXCEPTION 'a status event never changes' USING ERRCODE = 'check_violation';
        END $$;
        CREATE TRIGGER pass_status_event_guard BEFORE UPDATE OR DELETE ON cred.pass_status_event
            FOR EACH ROW EXECUTE FUNCTION cred.pass_status_event_guard();
        ALTER TABLE cred.pass_status_event ENABLE ROW LEVEL SECURITY;
        ALTER TABLE cred.pass_status_event FORCE ROW LEVEL SECURITY;
        CREATE POLICY tenant_isolation ON cred.pass_status_event USING {RULE} WITH CHECK {RULE};
    """)


def downgrade() -> None:
    _run("""
        DROP TABLE cred.pass_status_event;
        DROP FUNCTION cred.pass_status_event_guard();
    """)
