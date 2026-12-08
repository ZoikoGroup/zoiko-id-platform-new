"""Count the photographs a session has had refused, so a limit can end it (CR-196).

Revision ID: verify_api_0026
Revises: verify_api_0025
Create Date: 2026-12-07

A refused photograph spends no try, so nothing stopped a person (or a script) from sending photograph after photograph to learn what a document says. The count is kept on the session; the limit is set by the deployment.
"""

from zid_platform.migrations import execute_script as _run

revision = "verify_api_0026"
down_revision = "verify_api_0025"
branch_labels = None
depends_on = None


def upgrade() -> None:
    _run("""
        ALTER TABLE verify.api_session ADD COLUMN refusals integer NOT NULL DEFAULT 0 CHECK (refusals >= 0);
    """)


def downgrade() -> None:
    _run("""
        ALTER TABLE verify.api_session DROP COLUMN refusals;
    """)
