"""The name check: a company may send the person's name when it creates the session, or turn the typed-name check off for an application (CR-187).

Revision ID: verify_api_0024
Revises: verify_api_0023
Create Date: 2026-12-04

`api_application.name_check_required` (default true, which is today's behaviour): when false and the company sent no name, the hosted page does not ask for one and the decision does not list a name check.
`api_session.expected_name` is the person's name as the COMPANY supplied it, held only until the person has finished (the link ending clears it, as does an erasure case) and never returned by the API.
"""

from zid_platform.migrations import execute_script as _run

revision = "verify_api_0024"
down_revision = "verify_api_0023"
branch_labels = None
depends_on = None


def upgrade() -> None:
    _run("""
        ALTER TABLE verify.api_application
            ADD COLUMN name_check_required boolean NOT NULL DEFAULT true;
        ALTER TABLE verify.api_session
            ADD COLUMN expected_name text;
    """)


def downgrade() -> None:
    _run("""
        ALTER TABLE verify.api_session DROP COLUMN expected_name;
        ALTER TABLE verify.api_application DROP COLUMN name_check_required;
    """)
