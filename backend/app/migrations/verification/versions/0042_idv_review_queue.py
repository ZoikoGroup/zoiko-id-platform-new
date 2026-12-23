"""Identity checks sent to an operator for a look (CR-190).

Revision ID: verification_0042
Revises: verification_0041
Create Date: 2026-12-23

idv_review_queue: one row per case a person sent for review after every photo try failed. It holds the case id, when it was asked for, and how it ended. No photograph and no personal detail:
the two photographs sit in the evidence vault (idv_case_media), for seven days. Tenant-scoped under row-level security; the operator plane lists and settles every company's rows only inside
the `operator` value of the `app.idv_review_scope` setting.
"""

from zid_platform.migrations import execute_script as _run

revision = "verification_0042"
down_revision = "verification_0041"
branch_labels = None
depends_on = None

RULE = "(tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)"
OPERATOR = "current_setting('app.idv_review_scope', true) = 'operator'"


def upgrade() -> None:
    _run(f"""
        CREATE TABLE verify.idv_review_queue (
            case_id        uuid PRIMARY KEY,
            tenant_id      uuid NOT NULL,
            requested_at   timestamptz NOT NULL,
            status         text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'APPROVED', 'REJECTED')),
            decided_at     timestamptz,
            decided_by     uuid,
            decision_code  text CHECK (decision_code IS NULL OR length(decision_code) <= 60),
            retain_until   timestamptz NOT NULL
        );
        CREATE INDEX idv_review_queue_open ON verify.idv_review_queue (requested_at) WHERE status = 'OPEN';
        ALTER TABLE verify.idv_review_queue ENABLE ROW LEVEL SECURITY;
        ALTER TABLE verify.idv_review_queue FORCE ROW LEVEL SECURITY;
        CREATE POLICY tenant_isolation ON verify.idv_review_queue USING {RULE} WITH CHECK {RULE};
        CREATE POLICY idv_review_operator ON verify.idv_review_queue USING ({OPERATOR}) WITH CHECK ({OPERATOR});
    """)


def downgrade() -> None:
    _run("DROP TABLE verify.idv_review_queue;")
