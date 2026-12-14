"""A company-verification reviewer can find which tenant a case belongs to (single-operator review).

Revision ID: organization_0020
Revises: organization_0019
Create Date: 2026-12-14

The operator console works a customer's company-verification case under that customer's own tenant scope. To know which tenant that is, the
operator plane reads org.kyb_case across tenants, the same way a screening reviewer reads verify.screening_request: a SELECT-only policy that holds
only while `app.kyb_reviewer` is set to 'on' inside one transaction. It adds no write access and no other table.
"""

from zid_platform.migrations import execute_script as _run

revision = "organization_0020"
down_revision = "organization_0019"
branch_labels = None
depends_on = None


def upgrade() -> None:
    _run(
        "CREATE POLICY reviewer_read ON org.kyb_case FOR SELECT USING (current_setting('app.kyb_reviewer', true) = 'on');"
    )


def downgrade() -> None:
    _run("DROP POLICY reviewer_read ON org.kyb_case;")
