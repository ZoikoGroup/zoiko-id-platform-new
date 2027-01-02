"""SSO: where an app may send a person after they sign out of Zoiko iD.

Revision ID: session_0009
Revises: session_0008
Create Date: 2026-12-31

CR-214 (SSO step A5, part 1).
- authn.oauth_client.post_logout_redirect_uris: exact URLs the app registered for the "you are signed out"
  return trip. Nothing else is ever redirected to after a sign-out.
"""

from zid_platform.migrations import execute_script as _run

revision = "session_0009"
down_revision = "session_0008"
branch_labels = None
depends_on = None


def upgrade() -> None:
    _run("""
        ALTER TABLE authn.oauth_client ADD COLUMN post_logout_redirect_uris text[] NOT NULL DEFAULT '{}';
    """)


def downgrade() -> None:
    _run("""
        ALTER TABLE authn.oauth_client DROP COLUMN post_logout_redirect_uris;
    """)
