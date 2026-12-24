"""A ledger of what each company used, by SKU (ZID-COM-PRC-001), and nothing else.

Revision ID: commercial_0051
Revises: commercial_0050
Create Date: 2026-12-24

A product records one row per billable unit-batch with an idempotency key, so a retry or a duplicate delivery counts once. The month's statement is worked out from these rows and the live rate
card, by the directive's formula. The rows are append-only: a correction is a new row with its own key, never an edit. Nothing here raises an invoice. The directive says no invoice may be started from
the proposal alone until Finance has verified it, so a statement is a statement and the invoice step stays separate and off.
"""

from zid_platform.migrations import execute_script as _run

revision = "commercial_0051"
down_revision = "commercial_0050"
branch_labels = None
depends_on = None


def upgrade() -> None:
    _run("""
        CREATE TABLE commercial.sku_usage (
            usage_id        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            tenant_id       uuid NOT NULL,
            sku             text NOT NULL CHECK (sku ~ '^[A-Z][A-Z0-9-]{2,15}$'),
            quantity        bigint NOT NULL CHECK (quantity > 0 AND quantity <= 1000000000),
            occurred_at     timestamptz NOT NULL,
            idempotency_key text NOT NULL CHECK (char_length(idempotency_key) BETWEEN 1 AND 200),
            recorded_at     timestamptz NOT NULL DEFAULT now(),
            UNIQUE (tenant_id, idempotency_key)
        );
        CREATE INDEX sku_usage_by_month ON commercial.sku_usage (tenant_id, occurred_at);
        ALTER TABLE commercial.sku_usage ENABLE ROW LEVEL SECURITY;
        ALTER TABLE commercial.sku_usage FORCE ROW LEVEL SECURITY;
        CREATE POLICY tenant_isolation ON commercial.sku_usage
            USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
            WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
        CREATE POLICY operator_scope ON commercial.sku_usage FOR SELECT
            USING (current_setting('app.commercial_scope', true) = 'operator');
        CREATE FUNCTION commercial.sku_usage_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
            RAISE EXCEPTION 'commercial.sku_usage is append-only (% refused): record a correction as a new row', TG_OP USING ERRCODE = 'restrict_violation';
        END $$;
        CREATE TRIGGER sku_usage_append_only BEFORE UPDATE OR DELETE ON commercial.sku_usage
            FOR EACH ROW EXECUTE FUNCTION commercial.sku_usage_append_only();
    """)


def downgrade() -> None:
    _run("""
        DROP TABLE commercial.sku_usage;
        DROP FUNCTION commercial.sku_usage_append_only();
    """)
