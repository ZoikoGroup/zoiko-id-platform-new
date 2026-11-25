"""Zoiko iD Pass one-time issuance offers (ZID-CP-WF11 05.02, 06 Credential issuance, PASS-03).

Revision ID: credential_0016
Revises: credential_0015
Create Date: 2026-11-25

pass_offer: a one-time OID4VCI pre-authorized offer for one accepted enrollment of one person. Only hashes of the pre-authorized code and the
transaction code are kept. OPEN until it is redeemed once, locked after too many wrong transaction codes, or superseded by a newer offer; it expires.
credential_record gains the Pass schema version and the evidence reference it was issued from (kept here, never in the credential), and a Pass
credential has no issuer configuration: exactly one of the two applies.
"""

from zid_platform.migrations import execute_script as _run

revision = "credential_0016"
down_revision = "credential_0015"
branch_labels = None
depends_on = None

RULE = "(tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)"


def upgrade() -> None:
    _run(f"""
        ALTER TABLE cred.credential_record ALTER COLUMN configuration_id DROP NOT NULL;
        ALTER TABLE cred.credential_record
            ADD COLUMN pass_schema_id text,
            ADD COLUMN pass_schema_version integer,
            ADD COLUMN pass_evidence_ref text,
            ADD CONSTRAINT credential_record_one_basis CHECK ((configuration_id IS NULL) <> (pass_schema_id IS NULL)),
            ADD CONSTRAINT credential_record_pass_evidence CHECK (pass_schema_id IS NULL OR (pass_schema_version IS NOT NULL AND pass_evidence_ref IS NOT NULL));

        CREATE TABLE cred.pass_offer (
            offer_id              uuid PRIMARY KEY,
            tenant_id             uuid NOT NULL,
            enrollment_id         uuid NOT NULL,
            subject_principal_id  uuid NOT NULL,
            code_hash             text NOT NULL UNIQUE CHECK (code_hash ~ '^[0-9a-f]{{64}}$'),
            tx_code_hash          text NOT NULL CHECK (tx_code_hash ~ '^[0-9a-f]{{64}}$'),
            tx_attempts           integer NOT NULL DEFAULT 0 CHECK (tx_attempts >= 0),
            status                text NOT NULL CHECK (status IN ('OPEN', 'REDEEMED', 'LOCKED', 'SUPERSEDED')),
            created_at            timestamptz NOT NULL,
            expires_at            timestamptz NOT NULL CHECK (expires_at > created_at),
            redeemed_at           timestamptz,
            credential_id         uuid REFERENCES cred.credential_record (credential_id),
            CHECK ((status = 'REDEEMED') = (credential_id IS NOT NULL))
        );
        CREATE UNIQUE INDEX pass_offer_one_open ON cred.pass_offer (enrollment_id) WHERE status = 'OPEN';
        CREATE FUNCTION cred.pass_offer_guard() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
            IF TG_OP = 'DELETE' OR OLD.status <> 'OPEN' THEN
                RAISE EXCEPTION 'a used, locked or superseded offer never changes' USING ERRCODE = 'check_violation';
            END IF;
            RETURN NEW;
        END $$;
        CREATE TRIGGER pass_offer_guard BEFORE UPDATE OR DELETE ON cred.pass_offer
            FOR EACH ROW EXECUTE FUNCTION cred.pass_offer_guard();
        ALTER TABLE cred.pass_offer ENABLE ROW LEVEL SECURITY;
        ALTER TABLE cred.pass_offer FORCE ROW LEVEL SECURITY;
        CREATE POLICY tenant_isolation ON cred.pass_offer USING {RULE} WITH CHECK {RULE};
    """)


def downgrade() -> None:
    _run("""
        DROP TABLE cred.pass_offer;
        DROP FUNCTION cred.pass_offer_guard();
        ALTER TABLE cred.credential_record DROP CONSTRAINT credential_record_pass_evidence, DROP CONSTRAINT credential_record_one_basis,
            DROP COLUMN pass_evidence_ref, DROP COLUMN pass_schema_version, DROP COLUMN pass_schema_id;
        ALTER TABLE cred.credential_record ALTER COLUMN configuration_id SET NOT NULL;
    """)
