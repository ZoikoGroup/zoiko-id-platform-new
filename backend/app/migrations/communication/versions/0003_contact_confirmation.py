"""An organization's notice contact is confirmed by its own inbox, and two more purposes (Privacy, Incident).

Revision ID: communication_0003
Revises: communication_0002
Create Date: 2026-12-10

email_contact.confirmed_at: when the address's owner confirmed it from that inbox. Every contact that exists today is marked confirmed now, so no one stops
receiving mail; a contact added from now on waits for its confirmation. A person's own security contact is confirmed by the existing email-change flow. The
purpose list gains PRIVACY and INCIDENT; a notice of that class goes to such a contact first, and to the usual contact when none is set.
"""

from zid_platform.migrations import execute_script as _run

revision = "communication_0003"
down_revision = "communication_0002"
branch_labels = None
depends_on = None


def upgrade() -> None:
    _run("""
        ALTER TABLE platform.email_contact ADD COLUMN confirmed_at timestamptz NOT NULL DEFAULT now();
        ALTER TABLE platform.email_contact ALTER COLUMN confirmed_at DROP NOT NULL;
        ALTER TABLE platform.email_contact ALTER COLUMN confirmed_at DROP DEFAULT;
        ALTER TABLE platform.email_contact DROP CONSTRAINT email_contact_purpose_check;
        ALTER TABLE platform.email_contact ADD CONSTRAINT email_contact_purpose_check
            CHECK (purpose IN ('PRINCIPAL', 'OWNER', 'BILLING', 'SECURITY', 'TECHNICAL', 'PRIVACY', 'INCIDENT'));
    """)


def downgrade() -> None:
    _run("""
        DELETE FROM platform.email_contact WHERE purpose IN ('PRIVACY', 'INCIDENT');
        ALTER TABLE platform.email_contact DROP CONSTRAINT email_contact_purpose_check;
        ALTER TABLE platform.email_contact ADD CONSTRAINT email_contact_purpose_check
            CHECK (purpose IN ('PRINCIPAL', 'OWNER', 'BILLING', 'SECURITY', 'TECHNICAL'));
        ALTER TABLE platform.email_contact DROP COLUMN confirmed_at;
    """)
