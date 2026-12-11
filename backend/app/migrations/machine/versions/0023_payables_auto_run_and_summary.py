"""Payables (CR-191): the bill agent can look at a bill the moment a person makes it ready, a clearly read upload can become a bill at once, and the
finance contact gets one summary a day of what the agent approved.

Revision ID: machine_0023
Revises: machine_0022
Create Date: 2026-12-10

Both switches are off until the company turns them on. `auto_run_on_ready` only starts the bill agent inside the request of the person who added or
corrected the bill, with that person's own decision, exactly as if they had pressed "Run bill agent": the agent is still never started without a person.
`add_read_bills` makes an upload a bill only when the reader found the supplier (one already in the register), the reference, the amount and the
currency; anything else stays a suggestion for a person to finish. `agent_summary_through` is the end of the last period the daily summary covered.
"""

from zid_platform.migrations import execute_script as _run

revision = "machine_0023"
down_revision = "machine_0022"
branch_labels = None
depends_on = None


def upgrade() -> None:
    _run("""
        ALTER TABLE agent.payables_policy
            ADD COLUMN auto_run_on_ready     boolean NOT NULL DEFAULT false,
            ADD COLUMN add_read_bills        boolean NOT NULL DEFAULT false,
            ADD COLUMN agent_summary_through timestamptz;
    """)


def downgrade() -> None:
    _run("""
        ALTER TABLE agent.payables_policy
            DROP COLUMN agent_summary_through,
            DROP COLUMN add_read_bills,
            DROP COLUMN auto_run_on_ready;
    """)
