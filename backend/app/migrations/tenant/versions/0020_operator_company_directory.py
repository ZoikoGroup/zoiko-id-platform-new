"""The operator plane may read the list of companies (CR-210).

Revision ID: tenant_0020
Revises: tenant_0019
Create Date: 2026-12-28

Every tenant table is isolated by company. So that an operator can choose a company from a list, `platform.tenant` also allows SELECT while `app.tenant_directory_scope` is `operator`. It is read-only, covers this one
table (no members, roles or configuration) and is set only by `tenant.ports.company_directory` for the statement that reads it.
"""

from zid_platform.migrations import execute_script as _run

revision = "tenant_0020"
down_revision = "tenant_0019"
branch_labels = None
depends_on = None


def upgrade() -> None:
    _run("""
        CREATE POLICY tenant_operator_directory ON platform.tenant FOR SELECT
            USING (current_setting('app.tenant_directory_scope', true) = 'operator');
    """)


def downgrade() -> None:
    _run("""
        DROP POLICY tenant_operator_directory ON platform.tenant;
    """)
