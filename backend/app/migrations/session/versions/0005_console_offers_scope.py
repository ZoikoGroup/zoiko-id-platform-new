"""Existing workspaces' console clients may request issuer:offers.read (CR-189 follow-up).

Revision ID: session_0005
Revises: session_0004
Create Date: 2026-12-08

The Zoiko iD Pass change (CR-189) made the web console ask for `issuer:offers.read` on every sign-in and added the scope to the console client that a NEW workspace
gets (ZID_TENANT_CONSOLE_SCOPES), but it left the console clients that already existed without it, so sign-in on any older workspace ended with "Sign-in could not be
completed" at /oauth2/authorize. This adds the scope to every active first-party console client that lacks it. It touches nothing else and is safe to run twice.
"""

from zid_platform.migrations import execute_script as _run

revision = "session_0005"
down_revision = "session_0004"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # authn.oauth_client forces row-level security, which binds even its owner, and the migration runs as that plain owner role (no BYPASSRLS), so without lifting the
    # force for this one statement it would see no rows and change nothing (the same pattern as authority_0005 and commercial_0021).
    _run("""
        ALTER TABLE authn.oauth_client NO FORCE ROW LEVEL SECURITY;
        UPDATE authn.oauth_client
           SET scopes = array_append(scopes, 'issuer:offers.read')
         WHERE first_party
           AND client_id LIKE 'zid-console-%'
           AND status = 'ACTIVE'
           AND NOT ('issuer:offers.read' = ANY (scopes));
        ALTER TABLE authn.oauth_client FORCE ROW LEVEL SECURITY;
    """)


def downgrade() -> None:
    pass  # a scope a client may request is not data a rollback should take away
