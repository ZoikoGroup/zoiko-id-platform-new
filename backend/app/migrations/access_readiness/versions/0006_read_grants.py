"""A signed, single-use grant for every read of the access readiness agent (1 Dec 2026; design: docs/specs/daara-remaining-design.md item 5).

Revision ID: access_readiness_0006
Revises: access_readiness_0005
Create Date: 2026-12-01

One row per grant: the id the grant carries (`jti`), the run, the tool, the resource, the page, the digest of the arguments it was issued for, when it was issued and
when it expires, when it was redeemed (set once: a second redemption finds it set and is refused), and the digest of what the read returned. After issue only the
redemption and the result digest move forward, once each. Never deleted. Tenant-scoped under row-level security.
"""

from zid_platform.migrations import execute_script as _run

revision = "access_readiness_0006"
down_revision = "access_readiness_0005"
branch_labels = None
depends_on = None


def upgrade() -> None:
    _run("""
        CREATE TABLE agent.access_review_read_grant (
            jti            uuid PRIMARY KEY,
            tenant_id      uuid NOT NULL,
            run_id         uuid NOT NULL,
            tool           text NOT NULL,
            resource       text NOT NULL,
            page           integer NOT NULL CHECK (page >= 0),
            args_sha256    text NOT NULL CHECK (args_sha256 ~ '^sha256:[0-9a-f]{64}$'),
            issued_at      timestamptz NOT NULL DEFAULT now(),
            expires_at     timestamptz NOT NULL,
            redeemed_at    timestamptz,
            result_sha256  text CHECK (result_sha256 IS NULL OR result_sha256 ~ '^sha256:[0-9a-f]{64}$'),
            FOREIGN KEY (tenant_id, run_id) REFERENCES agent.access_review_run (tenant_id, run_id)
        );
        CREATE INDEX access_review_read_grant_run ON agent.access_review_read_grant (run_id, tool);

        CREATE FUNCTION agent.access_review_read_grant_guard() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
            IF TG_OP = 'DELETE' THEN
                RAISE EXCEPTION 'a read grant is never deleted' USING ERRCODE = 'check_violation';
            END IF;
            IF (NEW.jti, NEW.tenant_id, NEW.run_id, NEW.tool, NEW.resource, NEW.page, NEW.args_sha256, NEW.issued_at, NEW.expires_at)
               IS DISTINCT FROM
               (OLD.jti, OLD.tenant_id, OLD.run_id, OLD.tool, OLD.resource, OLD.page, OLD.args_sha256, OLD.issued_at, OLD.expires_at) THEN
                RAISE EXCEPTION 'a read grant states what was issued and never changes' USING ERRCODE = 'check_violation';
            END IF;
            IF OLD.redeemed_at IS NOT NULL AND NEW.redeemed_at IS DISTINCT FROM OLD.redeemed_at THEN
                RAISE EXCEPTION 'a read grant is redeemed once' USING ERRCODE = 'check_violation';
            END IF;
            IF OLD.result_sha256 IS NOT NULL AND NEW.result_sha256 IS DISTINCT FROM OLD.result_sha256 THEN
                RAISE EXCEPTION 'the result digest of a read grant is set once' USING ERRCODE = 'check_violation';
            END IF;
            RETURN NEW;
        END $$;
        CREATE TRIGGER access_review_read_grant_guard BEFORE UPDATE OR DELETE ON agent.access_review_read_grant
            FOR EACH ROW EXECUTE FUNCTION agent.access_review_read_grant_guard();

        ALTER TABLE agent.access_review_read_grant ENABLE ROW LEVEL SECURITY;
        ALTER TABLE agent.access_review_read_grant FORCE ROW LEVEL SECURITY;
        CREATE POLICY tenant_isolation ON agent.access_review_read_grant
            USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
            WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
    """)


def downgrade() -> None:
    _run("""
        DROP TABLE agent.access_review_read_grant;
        DROP FUNCTION agent.access_review_read_grant_guard();
    """)
