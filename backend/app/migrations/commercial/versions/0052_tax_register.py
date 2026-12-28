"""The operator's tax register, and the tax collected with a plan's first month.

Revision ID: commercial_0052
Revises: commercial_0051
Create Date: 2026-12-26

- commercial.tax_rate: the rate an operator enters for a billing country, used by every charge. A row is never edited: the newest row of a country is the one in force. A NULL percentage means the
  country is not set up. Everyone may read (the buyer is shown the tax); only the operator scope may write. No rates are seeded.
- commercial.activation_payment keeps the tax collected with the first month's fee. `amount` stays the net fee; an invoice that credits the fee gives the same tax back.
"""

from zid_platform.migrations import execute_script as _run

revision = "commercial_0052"
down_revision = "commercial_0051"
branch_labels = None
depends_on = None


def upgrade() -> None:
    _run("""
        CREATE TABLE commercial.tax_rate (
            rate_id     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            country     text NOT NULL CHECK (country ~ '^[A-Z]{2}$'),
            tax_name    text NOT NULL,
            percent     numeric(6, 3) CHECK (percent >= 0 AND percent < 100),
            set_by      uuid NOT NULL,
            created_at  timestamptz NOT NULL DEFAULT now()
        );
        CREATE INDEX tax_rate_current ON commercial.tax_rate (country, created_at DESC);
        ALTER TABLE commercial.tax_rate ENABLE ROW LEVEL SECURITY;
        ALTER TABLE commercial.tax_rate FORCE ROW LEVEL SECURITY;
        CREATE POLICY tax_rate_read ON commercial.tax_rate FOR SELECT USING (true);
        CREATE POLICY tax_rate_operator ON commercial.tax_rate FOR INSERT WITH CHECK (current_setting('app.commercial_scope', true) = 'operator');
        CREATE FUNCTION commercial.tax_rate_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
            RAISE EXCEPTION 'commercial.tax_rate is append-only (% refused): enter a new rate instead', TG_OP USING ERRCODE = 'restrict_violation';
        END $$;
        CREATE TRIGGER tax_rate_append_only BEFORE UPDATE OR DELETE ON commercial.tax_rate FOR EACH ROW EXECUTE FUNCTION commercial.tax_rate_append_only();
        ALTER TABLE commercial.activation_payment ADD COLUMN tax_amount numeric(18, 2) NOT NULL DEFAULT 0 CHECK (tax_amount >= 0), ADD COLUMN tax_code text;
    """)


def downgrade() -> None:
    _run("""
        ALTER TABLE commercial.activation_payment DROP COLUMN tax_amount, DROP COLUMN tax_code;
        DROP TABLE commercial.tax_rate;
        DROP FUNCTION commercial.tax_rate_append_only();
    """)
