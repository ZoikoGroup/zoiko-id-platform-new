"""Zoiko iD Pass presentation requests (ZID-CP-WF11 05.04, 07 POST /v1/pass/presentation-requests, PASS-05).

Revision ID: credential_0018
Revises: credential_0017
Create Date: 2026-11-25

pass_presentation_request: a signed, short-lived request from a relying party that passed every trust check when it was made (verified company,
active registration for this purpose, claims within that registration, a return address on a verified domain). It is read by its unguessable id
only, by the holder's wallet in any tenant, so it is not tenant-scoped and holds no personal data: the RP's identity, purpose, claim names, nonce.
A request never changes.
"""

from zid_platform.migrations import execute_script as _run

revision = "credential_0018"
down_revision = "credential_0017"
branch_labels = None
depends_on = None


def upgrade() -> None:
    _run("""
        CREATE TABLE cred.pass_presentation_request (
            request_id       uuid PRIMARY KEY,
            rp_tenant_id     uuid NOT NULL,
            client_id        text NOT NULL,
            purpose          text NOT NULL,
            schema_id        text NOT NULL,
            required_claims  text[] NOT NULL,
            optional_claims  text[] NOT NULL,
            retention_days   integer NOT NULL,
            rp_domain        text NOT NULL,
            rp_kyb_claim     text NOT NULL,
            return_origin    text NOT NULL,
            environment      text NOT NULL CHECK (environment IN ('sandbox', 'production')),
            nonce            text NOT NULL UNIQUE,
            request_jwt      text NOT NULL,
            request_digest   text NOT NULL CHECK (request_digest ~ '^[0-9a-f]{64}$'),
            created_at       timestamptz NOT NULL,
            expires_at       timestamptz NOT NULL CHECK (expires_at > created_at)
        );
        CREATE FUNCTION cred.pass_presentation_request_guard() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
            RAISE EXCEPTION 'a presentation request never changes' USING ERRCODE = 'check_violation';
        END $$;
        CREATE TRIGGER pass_presentation_request_guard BEFORE UPDATE OR DELETE ON cred.pass_presentation_request
            FOR EACH ROW EXECUTE FUNCTION cred.pass_presentation_request_guard();
    """)


def downgrade() -> None:
    _run("""
        DROP TABLE cred.pass_presentation_request;
        DROP FUNCTION cred.pass_presentation_request_guard();
    """)
