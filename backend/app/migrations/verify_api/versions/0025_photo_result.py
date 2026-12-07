"""A refused photograph is kept too, with the reason: so a person at the company can see what was wrong (CR-195).

Revision ID: verify_api_0025
Revises: verify_api_0024
Create Date: 2026-12-07

Until now only a photograph that reached a decision was kept. One that was refused before anything was decided (the typed name was not on the document, the picture could not be read) was thrown away, so nobody at the
company could look at it to see what the person had sent. `result` says which kind a row is (SUBMITTED, the old behaviour, or REFUSED) and `reason_code` carries the refusal's code. Same encryption, same end date, same
recorded reason to open: only the rule for what is kept changes.
"""

from zid_platform.migrations import execute_script as _run

revision = "verify_api_0025"
down_revision = "verify_api_0024"
branch_labels = None
depends_on = None


def upgrade() -> None:
    _run("""
        ALTER TABLE verify.api_session_media
            ADD COLUMN result text NOT NULL DEFAULT 'SUBMITTED' CHECK (result IN ('SUBMITTED', 'REFUSED')),
            ADD COLUMN reason_code text CHECK (reason_code IS NULL OR reason_code ~ '^[A-Z0-9_]{1,80}$');
    """)


def downgrade() -> None:
    _run("""
        ALTER TABLE verify.api_session_media DROP COLUMN reason_code, DROP COLUMN result;
    """)
