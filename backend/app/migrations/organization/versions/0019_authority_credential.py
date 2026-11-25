"""Authority credentials and their verifier (ZID-CP-WF06 07.09 and 07.10, KYB+13, KYB+14).

Revision ID: organization_0019
Revises: organization_0018
Create Date: 2026-11-25

kyb_authority_credential: one signed credential issued from an active mandate whose authority claim was finalized (who issued it, with which key,
over which evidence digest). Tenant-scoped.
authority_credential_status: the credential's current status, by its id only (no tenant, no person, no company), so a relying party in another
organization can check it without seeing anything else (07.10 item 4).
authority_verification_nonce: each (audience, nonce) a verifier has seen; a second use is a replay (QA-46).
"""

from zid_platform.migrations import execute_script as _run

revision = "organization_0019"
down_revision = "organization_0018"
branch_labels = None
depends_on = None

RULE = "(tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)"


def upgrade() -> None:
    _run(f"""
        CREATE TABLE org.kyb_authority_credential (
            credential_id    uuid PRIMARY KEY,
            tenant_id        uuid NOT NULL,
            mandate_id       uuid NOT NULL REFERENCES org.kyb_mandate (mandate_id),
            key_id           text NOT NULL,
            evidence_digest  text NOT NULL CHECK (evidence_digest ~ '^[0-9a-f]{{64}}$'),
            issued_by        uuid NOT NULL,
            issued_at        timestamptz NOT NULL,
            valid_until      timestamptz NOT NULL
        );
        CREATE INDEX kyb_authority_credential_mandate ON org.kyb_authority_credential (mandate_id);
        CREATE FUNCTION org.kyb_authority_credential_guard() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
            RAISE EXCEPTION 'an issued credential record never changes' USING ERRCODE = 'check_violation';
        END $$;
        CREATE TRIGGER kyb_authority_credential_guard BEFORE UPDATE OR DELETE ON org.kyb_authority_credential
            FOR EACH ROW EXECUTE FUNCTION org.kyb_authority_credential_guard();
        ALTER TABLE org.kyb_authority_credential ENABLE ROW LEVEL SECURITY;
        ALTER TABLE org.kyb_authority_credential FORCE ROW LEVEL SECURITY;
        CREATE POLICY tenant_isolation ON org.kyb_authority_credential USING {RULE} WITH CHECK {RULE};

        CREATE TABLE org.authority_credential_status (
            credential_id  uuid PRIMARY KEY,
            status         text NOT NULL CHECK (status IN ('ISSUED', 'SUSPENDED', 'REVOKED')),
            changed_at     timestamptz NOT NULL,
            reason_code    text
        );
        CREATE FUNCTION org.authority_credential_status_guard() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
            IF TG_OP = 'DELETE' OR OLD.status = 'REVOKED' THEN
                RAISE EXCEPTION 'a revoked credential stays revoked' USING ERRCODE = 'check_violation';
            END IF;
            RETURN NEW;
        END $$;
        CREATE TRIGGER authority_credential_status_guard BEFORE UPDATE OR DELETE ON org.authority_credential_status
            FOR EACH ROW EXECUTE FUNCTION org.authority_credential_status_guard();

        CREATE TABLE org.authority_verification_nonce (
            audience  text NOT NULL,
            nonce     text NOT NULL,
            seen_at   timestamptz NOT NULL,
            PRIMARY KEY (audience, nonce)
        );
    """)


def downgrade() -> None:
    _run("""
        DROP TABLE org.authority_verification_nonce;
        DROP TABLE org.authority_credential_status;
        DROP FUNCTION org.authority_credential_status_guard();
        DROP TABLE org.kyb_authority_credential;
        DROP FUNCTION org.kyb_authority_credential_guard();
    """)
