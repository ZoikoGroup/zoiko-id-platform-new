"""The operator's record of what was done about a corrected result (CR-211).

Revision ID: verify_api_0033
Revises: verify_api_0032
Create Date: 2026-12-29

verify.correction_followup: one row per corrected result an operator has dealt with, or entered by hand for results the platform cannot detect. Identifiers and the operator's own
words only. A closed row cannot be changed and no row can be deleted.
"""

from zid_platform.migrations import execute_script as _run

revision = "verify_api_0033"
down_revision = "verify_api_0032"
branch_labels = None
depends_on = None

TENANT = "tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid"
OPERATOR = "current_setting('app.verify_api_scope', true) = 'operator'"


def upgrade() -> None:
    _run(f"""
        CREATE TABLE verify.correction_followup (
            followup_id uuid PRIMARY KEY,
            tenant_id   uuid NOT NULL,
            kind        text NOT NULL CHECK (kind IN ('VERIFY_API', 'IDENTITY_CASE', 'PASS', 'CREDENTIAL', 'OTHER')),
            reference   text NOT NULL CHECK (char_length(reference) BETWEEN 1 AND 200),
            revision    integer NOT NULL CHECK (revision >= 1),
            what        text CHECK (char_length(what) <= 500),
            opened_by   uuid,
            opened_at   timestamptz NOT NULL,
            closed_by   uuid,
            closed_at   timestamptz,
            resolution  text CHECK (char_length(resolution) BETWEEN 10 AND 1000),
            CHECK ((closed_at IS NULL) = (closed_by IS NULL) AND (closed_at IS NULL) = (resolution IS NULL)),
            UNIQUE (tenant_id, kind, reference, revision)
        );
        CREATE FUNCTION verify.correction_followup_keep() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
            IF TG_OP = 'DELETE' OR OLD.closed_at IS NOT NULL THEN
                RAISE EXCEPTION 'verify.correction_followup keeps closed rows (% refused)', TG_OP USING ERRCODE = 'restrict_violation';
            END IF;
            RETURN NEW;
        END $$;
        CREATE TRIGGER correction_followup_keep BEFORE UPDATE OR DELETE ON verify.correction_followup
            FOR EACH ROW EXECUTE FUNCTION verify.correction_followup_keep();
        ALTER TABLE verify.correction_followup ENABLE ROW LEVEL SECURITY;
        ALTER TABLE verify.correction_followup FORCE ROW LEVEL SECURITY;
        CREATE POLICY tenant_isolation ON verify.correction_followup USING ({TENANT}) WITH CHECK ({TENANT});
        CREATE POLICY verify_api_operator ON verify.correction_followup USING ({OPERATOR}) WITH CHECK ({OPERATOR});
    """)


def downgrade() -> None:
    _run("""
        DROP TABLE verify.correction_followup;
        DROP FUNCTION verify.correction_followup_keep();
    """)
