"""SSO: the email claim - what a person declined, and why an app says it asks.

Revision ID: session_0008
Revises: session_0007
Create Date: 2026-12-30

CR-214 (SSO step A4).
- authn.oauth_consent.declined: scopes the person allowed the app without. Kept, so they are not asked again at
  every sign-in.
- authn.oauth_client.claim_purposes: the app's own words for why it asks for a claim, shown at consent.
"""

from zid_platform.migrations import execute_script as _run

revision = "session_0008"
down_revision = "session_0007"
branch_labels = None
depends_on = None


def upgrade() -> None:
    _run("""
        ALTER TABLE authn.oauth_consent ADD COLUMN declined text[] NOT NULL DEFAULT '{}';
        ALTER TABLE authn.oauth_client ADD COLUMN claim_purposes jsonb;
    """)


def downgrade() -> None:
    _run("""
        ALTER TABLE authn.oauth_client DROP COLUMN claim_purposes;
        ALTER TABLE authn.oauth_consent DROP COLUMN declined;
    """)
