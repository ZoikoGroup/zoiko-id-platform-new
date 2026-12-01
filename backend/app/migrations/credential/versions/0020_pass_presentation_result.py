"""Zoiko iD Pass presentation results (ZID-CP-WF11 05.08, PASS-07).

Revision ID: credential_0020
Revises: credential_0019
Create Date: 2026-11-26

pass_presentation_result: the one verified answer to one request (a second is a replay), read by the requesting relying party only. It keeps
cryptographic validity, holder binding, status, source assurance and the pending business decision apart, and holds only the approved claims.
Never changes.
"""

from zid_platform.migrations import execute_script as _run

revision = "credential_0020"
down_revision = "credential_0019"
branch_labels = None
depends_on = None


def upgrade() -> None:
    _run("""
        CREATE TABLE cred.pass_presentation_result (
            request_id    uuid PRIMARY KEY REFERENCES cred.pass_presentation_request (request_id),
            rp_tenant_id  uuid NOT NULL,
            client_id     text NOT NULL,
            result        jsonb NOT NULL,
            received_at   timestamptz NOT NULL
        );
        CREATE FUNCTION cred.pass_presentation_result_guard() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
            RAISE EXCEPTION 'a presentation result never changes' USING ERRCODE = 'check_violation';
        END $$;
        CREATE TRIGGER pass_presentation_result_guard BEFORE UPDATE OR DELETE ON cred.pass_presentation_result
            FOR EACH ROW EXECUTE FUNCTION cred.pass_presentation_result_guard();
    """)


def downgrade() -> None:
    _run("""
        DROP TABLE cred.pass_presentation_result;
        DROP FUNCTION cred.pass_presentation_result_guard();
    """)
