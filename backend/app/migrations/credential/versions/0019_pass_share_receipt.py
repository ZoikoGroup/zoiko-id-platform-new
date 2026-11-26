"""Zoiko iD Pass share receipts (ZID-CP-WF11 05.05 item 6, 06 Consent & sharing receipt, PASS-06).

Revision ID: credential_0019
Revises: credential_0018
Create Date: 2026-11-26

pass_share_receipt: the holder's one decision on one signed request: the request digest it is bound to, the verified recipient and purpose, the
credential chosen and the exact claim names approved (no values). One decision per request: asking for more needs a new request and a new
approval. A receipt never changes. Tenant-scoped to the holder.
"""

from zid_platform.migrations import execute_script as _run

revision = "credential_0019"
down_revision = "credential_0018"
branch_labels = None
depends_on = None

RULE = "(tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)"


def upgrade() -> None:
    _run(f"""
        CREATE TABLE cred.pass_share_receipt (
            receipt_id            uuid PRIMARY KEY,
            tenant_id             uuid NOT NULL,
            subject_principal_id  uuid NOT NULL,
            request_id            uuid NOT NULL UNIQUE REFERENCES cred.pass_presentation_request (request_id),
            request_digest        text NOT NULL CHECK (request_digest ~ '^[0-9a-f]{{64}}$'),
            rp_client_id          text NOT NULL,
            rp_domain             text NOT NULL,
            purpose               text NOT NULL,
            decision              text NOT NULL CHECK (decision IN ('APPROVED', 'DECLINED')),
            credential_id         uuid REFERENCES cred.credential_record (credential_id),
            disclosed_claims      text[] NOT NULL,
            decided_at            timestamptz NOT NULL,
            CHECK ((decision = 'APPROVED') = (credential_id IS NOT NULL)),
            CHECK (decision = 'APPROVED' OR cardinality(disclosed_claims) = 0)
        );
        CREATE INDEX pass_share_receipt_subject ON cred.pass_share_receipt (subject_principal_id, decided_at DESC);
        CREATE FUNCTION cred.pass_share_receipt_guard() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
            RAISE EXCEPTION 'a share receipt never changes' USING ERRCODE = 'check_violation';
        END $$;
        CREATE TRIGGER pass_share_receipt_guard BEFORE UPDATE OR DELETE ON cred.pass_share_receipt
            FOR EACH ROW EXECUTE FUNCTION cred.pass_share_receipt_guard();
        ALTER TABLE cred.pass_share_receipt ENABLE ROW LEVEL SECURITY;
        ALTER TABLE cred.pass_share_receipt FORCE ROW LEVEL SECURITY;
        CREATE POLICY tenant_isolation ON cred.pass_share_receipt USING {RULE} WITH CHECK {RULE};
    """)


def downgrade() -> None:
    _run("""
        DROP TABLE cred.pass_share_receipt;
        DROP FUNCTION cred.pass_share_receipt_guard();
    """)
