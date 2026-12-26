"""Emailed invitation tickets: the invitee may create a password instead of a passkey.

Revision ID: authentication_0008
Revises: authentication_0007
Create Date: 2026-12-26

A ticket that was emailed to the invitee proves they read that inbox, which a ticket shown on the inviter's screen does not. Only an emailed
ticket carries the keyed hash of the address it went to, and only such a ticket can create a password. The address itself is not stored here:
it is the invitee's contact in the vault (platform.email_contact).
"""

from zid_platform.migrations import execute_script as _run

revision = "authentication_0008"
down_revision = "authentication_0007"
branch_labels = None
depends_on = None


def upgrade() -> None:
    _run("""
        ALTER TABLE authn.enrollment_ticket
            ADD COLUMN emailed_address_hash text
            CHECK (emailed_address_hash IS NULL OR char_length(emailed_address_hash) BETWEEN 16 AND 256);
    """)


def downgrade() -> None:
    _run("ALTER TABLE authn.enrollment_ticket DROP COLUMN emailed_address_hash;")
