"""UBO research leads (ZID-CP-WF06 07.04, KYB+12).

Revision ID: organization_0015
Revises: organization_0014
Create Date: 2026-11-25

ubo_research_lead: one proposed ownership or control link, from an analyst or an AI research assistant, with its citations. A lead is quarantined
until a reviewer other than its author accepts or rejects it on its own; one with no citation is UNSUPPORTED and can never be accepted. Only an
accepted lead reaches the ownership graph, as a new version whose link cites the lead's sources and the lead itself. Decisions are final.
"""

from zid_platform.migrations import execute_script as _run

revision = "organization_0015"
down_revision = "organization_0014"
branch_labels = None
depends_on = None


def upgrade() -> None:
    _run("""
        CREATE TABLE org.ubo_research_lead (
            lead_id        uuid PRIMARY KEY,
            tenant_id      uuid NOT NULL,
            case_id        uuid NOT NULL REFERENCES org.kyb_case (case_id),
            target         text NOT NULL,
            proposal       jsonb NOT NULL,
            citations      jsonb NOT NULL,
            origin         text NOT NULL CHECK (origin IN ('ANALYST', 'AI_ASSISTANT')),
            model_version  text,
            status         text NOT NULL CHECK (status IN ('QUARANTINED', 'UNSUPPORTED', 'ACCEPTED', 'REJECTED')),
            created_by     uuid NOT NULL,
            created_at     timestamptz NOT NULL,
            decided_by     uuid,
            decided_at     timestamptz,
            reason         text,
            graph_id       uuid REFERENCES org.ownership_graph (graph_id),
            CHECK (origin = 'ANALYST' OR model_version IS NOT NULL),
            CHECK (decided_by IS NULL OR decided_by <> created_by)
        );
        CREATE INDEX ubo_research_lead_case ON org.ubo_research_lead (tenant_id, case_id, status);
        CREATE FUNCTION org.ubo_research_lead_guard() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
            IF TG_OP = 'DELETE' OR OLD.status NOT IN ('QUARANTINED') THEN
                RAISE EXCEPTION 'a decided research lead is final' USING ERRCODE = 'check_violation';
            END IF;
            RETURN NEW;
        END $$;
        CREATE TRIGGER ubo_research_lead_final BEFORE UPDATE OR DELETE ON org.ubo_research_lead
            FOR EACH ROW EXECUTE FUNCTION org.ubo_research_lead_guard();
        ALTER TABLE org.ubo_research_lead ENABLE ROW LEVEL SECURITY;
        ALTER TABLE org.ubo_research_lead FORCE ROW LEVEL SECURITY;
        CREATE POLICY tenant_isolation ON org.ubo_research_lead
            USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
            WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
    """)


def downgrade() -> None:
    _run("DROP TABLE org.ubo_research_lead; DROP FUNCTION org.ubo_research_lead_guard();")
