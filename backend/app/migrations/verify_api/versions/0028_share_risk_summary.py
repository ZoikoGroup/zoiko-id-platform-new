"""A company can choose to receive the risk summary with each decision it fetches (CR-197).

Revision ID: verify_api_0028
Revises: verify_api_0027
Create Date: 2026-12-07

Off by default: the summary is advice for the company's own reviewers, shown in the console. A company that wants it in its own systems turns it on per application, and it then comes with the decision
the company's server reads (the level and the reasons, never a score).
"""

from zid_platform.migrations import execute_script as _run

revision = "verify_api_0028"
down_revision = "verify_api_0027"
branch_labels = None
depends_on = None


def upgrade() -> None:
    _run("""
        ALTER TABLE verify.api_application ADD COLUMN share_risk_summary boolean NOT NULL DEFAULT false;
    """)


def downgrade() -> None:
    _run("""
        ALTER TABLE verify.api_application DROP COLUMN share_risk_summary;
    """)
