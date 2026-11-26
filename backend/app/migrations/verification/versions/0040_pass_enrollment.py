"""Zoiko iD Pass enrollment consent records (ZID-CP-WF11 05.01, PASS-02).

Revision ID: verification_0040
Revises: verification_0039
Create Date: 2026-11-25

pass_enrollment: one person's ACCEPTED or DECLINED choice on an exact notice (version, digest, asked and served locale), for one case decision version
and one approved claim schema version, before anything is issued. Claim names only, no values. The record never changes except that an accepted
enrollment may be withdrawn once. Tenant-scoped.
"""

from zid_platform.migrations import execute_script as _run

revision = "verification_0040"
down_revision = "verification_0039"
branch_labels = None
depends_on = None

RULE = "(tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)"


def upgrade() -> None:
    _run(f"""
        CREATE TABLE verify.pass_enrollment (
            enrollment_id         uuid PRIMARY KEY,
            tenant_id             uuid NOT NULL,
            case_id               uuid NOT NULL REFERENCES verify.idv_case (case_id),
            subject_principal_id  uuid NOT NULL,
            decision_version      integer NOT NULL,
            schema_id             text NOT NULL,
            schema_version        integer NOT NULL,
            credential_format     text NOT NULL CHECK (credential_format IN ('SD_JWT_VC', 'W3C_VC_JOSE', 'MSO_MDOC')),
            claims                jsonb NOT NULL CHECK (jsonb_typeof(claims) = 'array'),
            decision              text NOT NULL CHECK (decision IN ('ACCEPTED', 'DECLINED')),
            notice_version        text NOT NULL,
            notice_digest         text NOT NULL CHECK (notice_digest ~ '^[0-9a-f]{{64}}$'),
            locale_asked          text NOT NULL,
            locale_served         text NOT NULL,
            decided_at            timestamptz NOT NULL,
            withdrawn_at          timestamptz,
            FOREIGN KEY (schema_id, schema_version) REFERENCES verify.pass_claim_schema (schema_id, version),
            CHECK (withdrawn_at IS NULL OR decision = 'ACCEPTED')
        );
        CREATE INDEX pass_enrollment_case ON verify.pass_enrollment (case_id);
        CREATE FUNCTION verify.pass_enrollment_guard() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
            IF TG_OP = 'DELETE' OR OLD.withdrawn_at IS NOT NULL
               OR (to_jsonb(NEW) - 'withdrawn_at') IS DISTINCT FROM (to_jsonb(OLD) - 'withdrawn_at') THEN
                RAISE EXCEPTION 'an enrollment record only gains its withdrawal, once' USING ERRCODE = 'check_violation';
            END IF;
            RETURN NEW;
        END $$;
        CREATE TRIGGER pass_enrollment_guard BEFORE UPDATE OR DELETE ON verify.pass_enrollment
            FOR EACH ROW EXECUTE FUNCTION verify.pass_enrollment_guard();
        ALTER TABLE verify.pass_enrollment ENABLE ROW LEVEL SECURITY;
        ALTER TABLE verify.pass_enrollment FORCE ROW LEVEL SECURITY;
        CREATE POLICY tenant_isolation ON verify.pass_enrollment USING {RULE} WITH CHECK {RULE};
    """)


def downgrade() -> None:
    _run("""
        DROP TABLE verify.pass_enrollment;
        DROP FUNCTION verify.pass_enrollment_guard();
    """)
