"""Payables (CR-208): the purchase agent. It approves a purchase a person asked for, up to the company's purchase limit; anything above the limit or
failing a check waits for another person. Off until the company chooses the agent and types the limit.

Revision ID: machine_0024
Revises: machine_0023
Create Date: 2026-12-27
"""

from zid_platform.migrations import execute_script as _run

revision = "machine_0024"
down_revision = "machine_0023"
branch_labels = None
depends_on = None


def upgrade() -> None:
    _run("""
        ALTER TABLE agent.payables_policy
            ADD COLUMN purchase_agent_id       uuid,
            ADD COLUMN purchase_mandate_id     uuid,
            ADD COLUMN purchase_represented_id uuid,
            ADD COLUMN purchase_enabled_by     uuid,
            ADD COLUMN purchase_limit          numeric(18,2) NOT NULL DEFAULT 0 CHECK (purchase_limit >= 0);
    """)


def downgrade() -> None:
    _run("""
        ALTER TABLE agent.payables_policy
            DROP COLUMN purchase_limit,
            DROP COLUMN purchase_enabled_by,
            DROP COLUMN purchase_represented_id,
            DROP COLUMN purchase_mandate_id,
            DROP COLUMN purchase_agent_id;
    """)
