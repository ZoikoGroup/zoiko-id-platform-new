"""Corporate authority documents (ZID-CP-WF06 07.06, KYB+07).

Revision ID: organization_0016
Revises: organization_0015
Create Date: 2026-11-25

kyb_authority_document: the source a representative's authority rests on: an office record, the constitution, a board resolution, a power of
attorney, a signed delegation or a vLEI role credential. It names who it empowers, the acts it covers, how many must sign together (quorum), when it
takes effect and when it ends, and what kind of issuer stands behind it. A second person verifies it before anything may rest on it; withdrawing it
revokes every mandate resting on it. A mandate may cite one (kyb_mandate.authority_document_id) and never reaches beyond it.
"""

from zid_platform.migrations import execute_script as _run

revision = "organization_0016"
down_revision = "organization_0015"
branch_labels = None
depends_on = None


def upgrade() -> None:
    _run("""
        CREATE TABLE org.kyb_authority_document (
            document_id      uuid PRIMARY KEY,
            tenant_id        uuid NOT NULL,
            case_id          uuid NOT NULL REFERENCES org.kyb_case (case_id),
            kind             text NOT NULL CHECK (kind IN ('OFFICE_RECORD', 'CONSTITUTION', 'BOARD_RESOLUTION', 'POWER_OF_ATTORNEY', 'SIGNED_DELEGATION', 'VLEI_ROLE')),
            issuer_class     text NOT NULL CHECK (issuer_class IN ('GOVERNMENT', 'ORGANIZATION', 'NOTARIZED', 'QVI_VLEI', 'DOCUMENT_REVIEWED')),
            source_ref       text NOT NULL CHECK (length(source_ref) BETWEEN 1 AND 512),
            proof_id         uuid REFERENCES org.kyb_proof (proof_id),
            document_hash    text CHECK (document_hash ~ '^[0-9a-f]{64}$'),
            persons          uuid[] NOT NULL CHECK (cardinality(persons) BETWEEN 1 AND 50),
            powers           text[] NOT NULL CHECK (cardinality(powers) BETWEEN 1 AND 20),
            signers_required integer NOT NULL CHECK (signers_required BETWEEN 1 AND 10),
            effective_from   timestamptz NOT NULL,
            expires_at       timestamptz,
            recorded_by      uuid NOT NULL,
            created_at       timestamptz NOT NULL,
            verified_by      uuid,
            verified_at      timestamptz,
            withdrawn_at     timestamptz,
            withdrawn_by     uuid,
            withdrawn_reason text,
            CHECK (expires_at IS NULL OR expires_at > effective_from),
            CHECK (signers_required <= cardinality(persons)),
            CHECK (verified_by IS NULL OR verified_by <> recorded_by),
            CHECK ((withdrawn_at IS NULL) = (withdrawn_by IS NULL) AND (withdrawn_at IS NULL) = (withdrawn_reason IS NULL))
        );
        CREATE INDEX kyb_authority_document_case ON org.kyb_authority_document (tenant_id, case_id);
        CREATE FUNCTION org.kyb_authority_document_guard() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
            IF TG_OP = 'DELETE' OR OLD.withdrawn_at IS NOT NULL THEN
                RAISE EXCEPTION 'an authority document is never deleted, and a withdrawn one never changes' USING ERRCODE = 'check_violation';
            END IF;
            IF (OLD.verified_by IS NOT NULL AND NEW.verified_by IS DISTINCT FROM OLD.verified_by)
               OR ROW(NEW.kind, NEW.issuer_class, NEW.source_ref, NEW.proof_id, NEW.document_hash, NEW.persons, NEW.powers, NEW.signers_required,
                      NEW.effective_from, NEW.expires_at, NEW.recorded_by)
                  IS DISTINCT FROM ROW(OLD.kind, OLD.issuer_class, OLD.source_ref, OLD.proof_id, OLD.document_hash, OLD.persons, OLD.powers,
                      OLD.signers_required, OLD.effective_from, OLD.expires_at, OLD.recorded_by) THEN
                RAISE EXCEPTION 'an authority document changes only by being verified once or withdrawn' USING ERRCODE = 'check_violation';
            END IF;
            RETURN NEW;
        END $$;
        CREATE TRIGGER kyb_authority_document_guard BEFORE UPDATE OR DELETE ON org.kyb_authority_document
            FOR EACH ROW EXECUTE FUNCTION org.kyb_authority_document_guard();
        ALTER TABLE org.kyb_authority_document ENABLE ROW LEVEL SECURITY;
        ALTER TABLE org.kyb_authority_document FORCE ROW LEVEL SECURITY;
        CREATE POLICY tenant_isolation ON org.kyb_authority_document
            USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
            WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
        ALTER TABLE org.kyb_mandate ADD COLUMN authority_document_id uuid REFERENCES org.kyb_authority_document (document_id);
        ALTER TABLE org.kyb_mandate ADD COLUMN signers_required integer NOT NULL DEFAULT 1 CHECK (signers_required BETWEEN 1 AND 10);
    """)


def downgrade() -> None:
    _run("""
        ALTER TABLE org.kyb_mandate DROP COLUMN signers_required;
        ALTER TABLE org.kyb_mandate DROP COLUMN authority_document_id;
        DROP TABLE org.kyb_authority_document;
        DROP FUNCTION org.kyb_authority_document_guard();
    """)
