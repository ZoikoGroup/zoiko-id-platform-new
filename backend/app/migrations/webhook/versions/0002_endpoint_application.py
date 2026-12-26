"""A webhook address may belong to one Verify application, so each project receives only its own results.

Revision ID: webhook_0002
Revises: webhook_0001
Create Date: 2026-12-26

NULL (every address before this) keeps the old behaviour: the address receives the events of the whole company.
"""

from zid_platform.migrations import execute_script as _run

revision = "webhook_0002"
down_revision = "webhook_0001"
branch_labels = None
depends_on = None


def upgrade() -> None:
    _run("ALTER TABLE events.webhook_endpoint ADD COLUMN application_id uuid;")


def downgrade() -> None:
    _run("ALTER TABLE events.webhook_endpoint DROP COLUMN application_id;")
