"""Business includes agent governance, spending budgets included (CR-203, 27 December 2026).

Revision ID: commercial_0055
Revises: commercial_0054
Create Date: 2026-12-27

Without it a Business agent could make no tool call that costs money: a budget needs agent governance, which was Scale and above.
"""

from zid_platform.migrations import execute_script as _run

revision = "commercial_0055"
down_revision = "commercial_0054"
branch_labels = None
depends_on = None


def upgrade() -> None:
    _run(
        "UPDATE commercial.plan_capability SET mode = 'INCLUDED', included_count = NULL WHERE capability_key = 'agent_governance' AND plan_code = 'BUSINESS';"
    )


def downgrade() -> None:
    _run(
        "UPDATE commercial.plan_capability SET mode = 'NONE', included_count = NULL WHERE capability_key = 'agent_governance' AND plan_code = 'BUSINESS';"
    )
