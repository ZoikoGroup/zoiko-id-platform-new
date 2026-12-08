"""Where a person has got to in the identity wizard (CR-188).

Revision ID: verification_0041
Revises: verification_0040
Create Date: 2026-12-04

idv_wizard_progress: one row per person: the screen they reached, the document type they chose and the country they chose. Nothing else: no photograph, no
name, no number, no date of birth. It lapses after 30 days. Tenant-scoped.
"""

from zid_platform.migrations import execute_script as _run

revision = "verification_0041"
down_revision = "verification_0040"
branch_labels = None
depends_on = None

RULE = "(tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)"


def upgrade() -> None:
    _run(f"""
        CREATE TABLE verify.idv_wizard_progress (
            tenant_id     uuid NOT NULL,
            principal_id  uuid NOT NULL,
            step          text NOT NULL CHECK (step IN ('INTRO', 'DETAILS', 'HOW', 'DOCUMENT', 'DOCUMENT_PHOTO', 'SELFIE', 'REVIEW')),
            doc_type      text NOT NULL DEFAULT '' CHECK (length(doc_type) <= 40),
            country       text NOT NULL DEFAULT '' CHECK (country = '' OR country ~ '^[A-Z]{{2}}$'),
            updated_at    timestamptz NOT NULL,
            expires_at    timestamptz NOT NULL,
            PRIMARY KEY (tenant_id, principal_id)
        );
        ALTER TABLE verify.idv_wizard_progress ENABLE ROW LEVEL SECURITY;
        ALTER TABLE verify.idv_wizard_progress FORCE ROW LEVEL SECURITY;
        CREATE POLICY tenant_isolation ON verify.idv_wizard_progress USING {RULE} WITH CHECK {RULE};
    """)


def downgrade() -> None:
    _run("DROP TABLE verify.idv_wizard_progress;")
