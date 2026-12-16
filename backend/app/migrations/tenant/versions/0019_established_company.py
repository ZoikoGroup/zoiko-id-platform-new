"""One workspace per company: which workspace holds each registered company (CR-195 follow-up).

Revision ID: tenant_0019
Revises: tenant_0018
Create Date: 2026-12-16

A company's record is unique inside one workspace and row-level security hides every other workspace's records, so two people could each build a workspace for the same
registered company. This is the one place that sees across workspaces: (country, hash of the registration number) -> the workspace that established it. The primary key
makes the claim race-safe: the first workspace to establish the company holds it and a second one is refused. It holds a hash, never the number, and grants nothing.
Not tenant-scoped (no RLS), like platform.workspace_directory. Companies established before this table existed are not in it; they are added the next time they are re-established.
"""

from zid_platform.migrations import execute_script as _run

revision = "tenant_0019"
down_revision = "tenant_0018"
branch_labels = None
depends_on = None


def upgrade() -> None:
    _run("""
        CREATE TABLE platform.established_company (
            jurisdiction       text        NOT NULL CHECK (length(jurisdiction) BETWEEN 1 AND 16),
            registration_hash  bytea       NOT NULL,
            tenant_id          uuid        NOT NULL REFERENCES platform.tenant (tenant_id),
            established_at     timestamptz NOT NULL DEFAULT now(),
            PRIMARY KEY (jurisdiction, registration_hash)
        );
        CREATE INDEX established_company_tenant ON platform.established_company (tenant_id);
    """)


def downgrade() -> None:
    _run("DROP TABLE platform.established_company;")
