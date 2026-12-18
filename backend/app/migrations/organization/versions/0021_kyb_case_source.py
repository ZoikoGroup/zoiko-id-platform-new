"""Where a company on a claim came from, and what the applicant told us about it (GLEIF search or entered by hand).

Revision ID: organization_0021
Revises: organization_0020
Create Date: 2026-12-18

org.kyb_case_source: one row per claim, added beside org.kyb_case (which is not changed). `company_source` says whether the applicant chose the company from a
GLEIF search result or typed it in because the search found nothing; a company typed in by hand has no LEI and is never marked verified because of that: it goes through
the same company check and certificate reading as any other claim. The website and address are what the applicant supplied (or GLEIF returned) and decide nothing.
"""

from zid_platform.migrations import execute_script as _run

revision = "organization_0021"
down_revision = "organization_0020"
branch_labels = None
depends_on = None


def upgrade() -> None:
    _run("""
        CREATE TABLE org.kyb_case_source (
            case_id         uuid PRIMARY KEY REFERENCES org.kyb_case (case_id),
            tenant_id       uuid NOT NULL,
            company_source  text NOT NULL CHECK (company_source IN ('GLEIF', 'MANUAL')),
            website         text CHECK (website IS NULL OR length(website) <= 300),
            address         text CHECK (address IS NULL OR length(address) <= 500),
            created_at      timestamptz NOT NULL
        );
        ALTER TABLE org.kyb_case_source ENABLE ROW LEVEL SECURITY;
        ALTER TABLE org.kyb_case_source FORCE ROW LEVEL SECURITY;
        CREATE POLICY tenant_isolation ON org.kyb_case_source
            USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
            WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
    """)


def downgrade() -> None:
    _run("DROP TABLE org.kyb_case_source;")
