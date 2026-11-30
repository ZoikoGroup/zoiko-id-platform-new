"""Zoiko iD Pass holder binding and inventory axes (ZID-CP-WF11 05.03, PASS-04).

Revision ID: credential_0017
Revises: credential_0016
Create Date: 2026-11-25

A Pass credential records the proofing grade it was issued from and how its holder key is protected, as two separate axes (05.03 item 2), so the
wallet can show them without a composite score.
"""

from zid_platform.migrations import execute_script as _run

revision = "credential_0017"
down_revision = "credential_0016"
branch_labels = None
depends_on = None


def upgrade() -> None:
    _run("""
        ALTER TABLE cred.credential_record
            ADD COLUMN pass_proofing_grade text,
            ADD COLUMN key_protection text CHECK (key_protection IN ('UNATTESTED', 'HARDWARE_ATTESTED')),
            ADD CONSTRAINT credential_record_pass_axes CHECK (pass_schema_id IS NULL OR (pass_proofing_grade IS NOT NULL AND key_protection IS NOT NULL));
        CREATE INDEX credential_record_holder_key ON cred.credential_record (holder_key_thumbprint) WHERE pass_schema_id IS NOT NULL;
    """)


def downgrade() -> None:
    _run("""
        DROP INDEX cred.credential_record_holder_key;
        ALTER TABLE cred.credential_record DROP CONSTRAINT credential_record_pass_axes, DROP COLUMN key_protection, DROP COLUMN pass_proofing_grade;
    """)
