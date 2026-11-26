"""Zoiko iD Pass claim schemas (ZID-CP-WF11 06 Issuer admission & claim policy, PASS-01).

Revision ID: verification_0039
Revises: verification_0038
Create Date: 2026-11-25

pass_claim_schema: the approved claims a Pass may carry for one market, each citing the proofing assertions it needs, the lowest grade it accepts,
the formats it may be issued in and how old the source proofing may be. Platform-wide (issuer policy, not a tenant's), no personal data.
A version is approved by someone other than its proposer; an approved version's content never changes, and at most one version is APPROVED.
"""

from zid_platform.migrations import execute_script as _run

revision = "verification_0039"
down_revision = "verification_0038"
branch_labels = None
depends_on = None


def upgrade() -> None:
    _run("""
        CREATE TABLE verify.pass_claim_schema (
            schema_id            text NOT NULL,
            version              integer NOT NULL CHECK (version > 0),
            market               text NOT NULL CHECK (market ~ '^[A-Z]{2}$'),
            claims               jsonb NOT NULL CHECK (jsonb_typeof(claims) = 'array' AND jsonb_array_length(claims) > 0),
            min_grade            text NOT NULL CHECK (min_grade IN ('FACE_MATCH_NO_LIVENESS', 'AUTOMATED_NO_CHIP', 'REVIEWED_NO_CHIP', 'CHIP_VERIFIED')),
            allowed_formats      text[] NOT NULL CHECK (cardinality(allowed_formats) > 0 AND allowed_formats <@ ARRAY['SD_JWT_VC', 'W3C_VC_JOSE', 'MSO_MDOC']),
            max_source_age_days  integer NOT NULL CHECK (max_source_age_days BETWEEN 1 AND 3650),
            status               text NOT NULL CHECK (status IN ('DRAFT', 'APPROVED', 'RETIRED')),
            proposed_by          uuid NOT NULL,
            proposed_at          timestamptz NOT NULL,
            approved_by          uuid,
            approved_at          timestamptz,
            PRIMARY KEY (schema_id, version),
            CHECK (approved_by IS NULL OR approved_by <> proposed_by),
            CHECK ((status = 'DRAFT') = (approved_by IS NULL))
        );
        CREATE UNIQUE INDEX pass_claim_schema_one_approved ON verify.pass_claim_schema (schema_id) WHERE status = 'APPROVED';
        CREATE FUNCTION verify.pass_claim_schema_guard() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
            IF TG_OP = 'DELETE' THEN
                RAISE EXCEPTION 'a claim schema version is never deleted' USING ERRCODE = 'check_violation';
            END IF;
            IF (NEW.schema_id, NEW.version, NEW.market, NEW.claims, NEW.min_grade, NEW.allowed_formats, NEW.max_source_age_days, NEW.proposed_by, NEW.proposed_at)
               IS DISTINCT FROM (OLD.schema_id, OLD.version, OLD.market, OLD.claims, OLD.min_grade, OLD.allowed_formats, OLD.max_source_age_days, OLD.proposed_by, OLD.proposed_at) THEN
                RAISE EXCEPTION 'a claim schema version''s content never changes' USING ERRCODE = 'check_violation';
            END IF;
            IF OLD.status = 'RETIRED' OR (OLD.status = 'APPROVED' AND NEW.status <> 'RETIRED') THEN
                RAISE EXCEPTION 'a claim schema only moves DRAFT -> APPROVED -> RETIRED' USING ERRCODE = 'check_violation';
            END IF;
            RETURN NEW;
        END $$;
        CREATE TRIGGER pass_claim_schema_guard BEFORE UPDATE OR DELETE ON verify.pass_claim_schema
            FOR EACH ROW EXECUTE FUNCTION verify.pass_claim_schema_guard();
    """)


def downgrade() -> None:
    _run("""
        DROP TABLE verify.pass_claim_schema;
        DROP FUNCTION verify.pass_claim_schema_guard();
    """)
