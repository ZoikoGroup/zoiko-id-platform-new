"""Unlimited identity verification has no limits (CR-210).

Revision ID: verify_api_0032
Revises: verify_api_0031
Create Date: 2026-12-28

No end date and no monthly figure: access stays until an operator takes it away.
"""

from zid_platform.migrations import execute_script as _run

revision = "verify_api_0032"
down_revision = "verify_api_0031"
branch_labels = None
depends_on = None


def upgrade() -> None:
    _run("""
        ALTER TABLE verify.unlimited_access DROP COLUMN expires_at, DROP COLUMN alert_monthly;
    """)


def downgrade() -> None:
    _run("""
        ALTER TABLE verify.unlimited_access ADD COLUMN alert_monthly integer CHECK (alert_monthly > 0);
        ALTER TABLE verify.unlimited_access ADD COLUMN expires_at timestamptz;
    """)
