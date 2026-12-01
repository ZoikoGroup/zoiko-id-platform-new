"""Per-claim maker/checker decisions (ZID-CP-WF06 07.08 and 05, KYB+09).

Revision ID: organization_0018
Revises: organization_0017
Create Date: 2026-11-25

kyb_claim_decision: one proposed state for one claim family of a KYB case (legal existence, ownership/control, person identity, authority), with
reason codes, a rationale, the evidence it rests on and the market policy version. A different person finalizes or returns it. Each claim keeps its
own version: a proposal names the version it builds on, and finalizing re-checks that nothing newer was finalized and no evidence arrived since it
was made (compare-and-swap), so a stale sign-off never lands. Decided rows never change.
"""

from zid_platform.migrations import execute_script as _run

revision = "organization_0018"
down_revision = "organization_0017"
branch_labels = None
depends_on = None

RULE = "(tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)"


def upgrade() -> None:
    _run(f"""
        CREATE TABLE org.kyb_claim_decision (
            decision_id     uuid PRIMARY KEY,
            tenant_id       uuid NOT NULL,
            case_id         uuid NOT NULL REFERENCES org.kyb_case (case_id),
            claim           text NOT NULL CHECK (claim IN ('LEGAL_EXISTENCE', 'OWNERSHIP_CONTROL', 'PERSON_IDENTITY', 'AUTHORITY')),
            version         integer NOT NULL CHECK (version >= 1),
            state           text NOT NULL,
            reason_codes    text[] NOT NULL CHECK (cardinality(reason_codes) BETWEEN 1 AND 20),
            rationale       text NOT NULL CHECK (length(rationale) BETWEEN 20 AND 4000),
            evidence_refs   text[] NOT NULL CHECK (cardinality(evidence_refs) BETWEEN 1 AND 50),
            policy_version  text NOT NULL CHECK (length(policy_version) BETWEEN 1 AND 128),
            maker           uuid NOT NULL,
            made_at         timestamptz NOT NULL,
            status          text NOT NULL CHECK (status IN ('PROPOSED', 'FINALIZED', 'RETURNED')),
            checker         uuid,
            checked_at      timestamptz,
            checker_note    text,
            CHECK (checker IS NULL OR checker <> maker),
            CHECK ((status = 'PROPOSED') = (checker IS NULL))
        );
        CREATE UNIQUE INDEX kyb_claim_decision_final ON org.kyb_claim_decision (case_id, claim, version) WHERE status = 'FINALIZED';
        CREATE INDEX kyb_claim_decision_case ON org.kyb_claim_decision (tenant_id, case_id, claim, status);
        CREATE FUNCTION org.kyb_claim_decision_guard() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
            IF TG_OP = 'DELETE' OR OLD.status <> 'PROPOSED' THEN
                RAISE EXCEPTION 'a decided claim decision never changes' USING ERRCODE = 'check_violation';
            END IF;
            RETURN NEW;
        END $$;
        CREATE TRIGGER kyb_claim_decision_guard BEFORE UPDATE OR DELETE ON org.kyb_claim_decision FOR EACH ROW EXECUTE FUNCTION org.kyb_claim_decision_guard();
        ALTER TABLE org.kyb_claim_decision ENABLE ROW LEVEL SECURITY;
        ALTER TABLE org.kyb_claim_decision FORCE ROW LEVEL SECURITY;
        CREATE POLICY tenant_isolation ON org.kyb_claim_decision USING {RULE} WITH CHECK {RULE};
    """)


def downgrade() -> None:
    _run("DROP TABLE org.kyb_claim_decision; DROP FUNCTION org.kyb_claim_decision_guard();")
