"""The free plan includes no agent identities (CR-201, 27 December 2026).

Revision ID: commercial_0054
Revises: commercial_0053
Create Date: 2026-12-27

The Estate marked Developer agent identities SANDBOX. While the Estate decides (band matrix REPORT_ONLY), a sandbox row allows the use and counts nothing, so a free company could register any number
of real agents. The published plan table says none below Business (CR-198).
"""

from zid_platform.migrations import execute_script as _run

revision = "commercial_0054"
down_revision = "commercial_0053"
branch_labels = None
depends_on = None


def upgrade() -> None:
    _run(
        "UPDATE commercial.plan_capability SET mode = 'NONE', included_count = NULL WHERE capability_key = 'agent_identity' AND plan_code = 'DEVELOPER';"
    )


def downgrade() -> None:
    _run(
        "UPDATE commercial.plan_capability SET mode = 'SANDBOX', included_count = NULL WHERE capability_key = 'agent_identity' AND plan_code = 'DEVELOPER';"
    )
