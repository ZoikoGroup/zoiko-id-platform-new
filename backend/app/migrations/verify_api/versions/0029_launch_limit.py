"""A launch link stays open while the person is still doing the check, up to a limit (CR-192).

Revision ID: verify_api_0029
Revises: verify_api_0028
Create Date: 2026-12-14

`launch_limit_at` is the latest the current link can be extended to. Links already issued have none and are never extended.
"""

from zid_platform.migrations import execute_script as _run

revision = "verify_api_0029"
down_revision = "verify_api_0028"
branch_labels = None
depends_on = None


def upgrade() -> None:
    _run("""
        ALTER TABLE verify.api_session ADD COLUMN launch_limit_at timestamptz;
    """)


def downgrade() -> None:
    _run("""
        ALTER TABLE verify.api_session DROP COLUMN launch_limit_at;
    """)
