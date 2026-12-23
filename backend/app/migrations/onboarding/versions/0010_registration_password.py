"""A sign-up request can carry the password hash the person chose (email and password sign-up).

Revision ID: onboarding_0010
Revises: onboarding_0009
Create Date: 2026-12-23

Sign-up now asks for an email address and a password; a passkey is added later, only if the person wants one. The password is never stored:
only its salted scrypt hash is held on the pending request, and only while the request is open. It is cleared the moment the inbox is
proved (the hash moves to the new account's own password credential), and when the request expires, is replaced or is ended, so an abandoned
request keeps no credential. The column is written once, at the request's creation, and then only cleared.
"""

from zid_platform.migrations import execute_script as _run

revision = "onboarding_0010"
down_revision = "onboarding_0009"
branch_labels = None
depends_on = None


def upgrade() -> None:
    _run("""
        ALTER TABLE platform.registration_intent
            ADD COLUMN password_hash text CHECK (password_hash IS NULL OR length(password_hash) <= 512);
    """)


def downgrade() -> None:
    pass  # a hash on a pending request is harmless to keep; dropping the column would lose the requests in flight
