"""The back of a two-sided identity document may be kept with a session's photographs (CR-212).

Revision ID: verify_api_0034
Revises: verify_api_0033
Create Date: 2026-12-29
"""

from zid_platform.migrations import execute_script as _run

revision = "verify_api_0034"
down_revision = "verify_api_0033"
branch_labels = None
depends_on = None


def upgrade() -> None:
    _run("""
        ALTER TABLE verify.api_session_media DROP CONSTRAINT api_session_media_kind_check;
        ALTER TABLE verify.api_session_media ADD CONSTRAINT api_session_media_kind_check CHECK (kind IN ('DOCUMENT', 'DOCUMENT_BACK', 'SELFIE'));
    """)


def downgrade() -> None:
    # held backs stay until they expire: the older rule is added without checking the rows already there
    _run("""
        ALTER TABLE verify.api_session_media DROP CONSTRAINT api_session_media_kind_check;
        ALTER TABLE verify.api_session_media ADD CONSTRAINT api_session_media_kind_check CHECK (kind IN ('DOCUMENT', 'SELFIE')) NOT VALID;
    """)
