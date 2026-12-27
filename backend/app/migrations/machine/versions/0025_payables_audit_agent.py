"""Payables (CR-208): the audit agent, which checks the trail of a bill or purchase after it is approved. Off until the company chooses it.

Revision ID: machine_0025
Revises: machine_0024
Create Date: 2026-12-27
"""

from zid_platform.migrations import execute_script as _run

revision = "machine_0025"
down_revision = "machine_0024"
branch_labels = None
depends_on = None


def upgrade() -> None:
    _run("""
        ALTER TABLE agent.payables_policy
            ADD COLUMN audit_agent_id   uuid,
            ADD COLUMN audit_enabled_by uuid;
    """)


def downgrade() -> None:
    _run("""
        ALTER TABLE agent.payables_policy
            DROP COLUMN audit_enabled_by,
            DROP COLUMN audit_agent_id;
    """)
