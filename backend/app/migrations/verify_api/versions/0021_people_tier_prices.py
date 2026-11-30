"""The identity-verification price of each plan tier, set by an operator (30 Nov 2026).

Revision ID: verify_api_0021
Revises: verify_api_0020
Create Date: 2026-11-30

Until now the per-check price and the monthly minimum of Essentials, Business and Advanced lived only in a read-only file (`verify-people-prices.yaml`). An operator could not change them.
`people_tier_price` holds them. A row is one price of one tier; it is never edited. A change is a NEW row, and the newest row of a tier is the one in force, so every earlier price stays as
history with who set it and when. It is separate from the platform plan price book on purpose: a verification is priced per completed check with a monthly floor, not per plan fee.

The list is the same for every company, so it is not tenant-scoped: everyone may read it (the public pricing page does), only the operator scope may write. The three starting rows are the
numbers on the pricing page (version 5.0). They are proposals until the owners confirm them; an operator replaces them from the console. Enterprise has no row: it is priced by agreement.
"""

from zid_platform.migrations import execute_script as _run

revision = "verify_api_0021"
down_revision = "verify_api_0020"
branch_labels = None
depends_on = None

OPERATOR = "current_setting('app.verify_api_scope', true) = 'operator'"


def upgrade() -> None:
    _run(f"""
        CREATE TABLE verify.people_tier_price (
            price_id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            tier             text NOT NULL CHECK (tier IN ('essentials', 'business', 'advanced')),
            currency         text NOT NULL CHECK (currency ~ '^[A-Z]{{3}}$'),
            charge           numeric(18, 6) NOT NULL CHECK (charge > 0),
            minimum_monthly  numeric(18, 2) NOT NULL CHECK (minimum_monthly >= 0),
            set_by           uuid,
            note             text,
            created_at       timestamptz NOT NULL DEFAULT now()
        );
        CREATE INDEX people_tier_price_current ON verify.people_tier_price (tier, created_at DESC);
        INSERT INTO verify.people_tier_price (tier, currency, charge, minimum_monthly, note) VALUES
            ('essentials', 'USD', 0.95, 49, 'Pricing page version 5.0 (proposed)'),
            ('business',   'USD', 1.29, 149, 'Pricing page version 5.0 (proposed)'),
            ('advanced',   'USD', 1.79, 299, 'Pricing page version 5.0 (proposed)');
        ALTER TABLE verify.people_tier_price ENABLE ROW LEVEL SECURITY;
        ALTER TABLE verify.people_tier_price FORCE ROW LEVEL SECURITY;
        CREATE POLICY people_tier_price_read ON verify.people_tier_price FOR SELECT USING (true);
        CREATE POLICY people_tier_price_operator ON verify.people_tier_price FOR INSERT WITH CHECK ({OPERATOR});
        CREATE FUNCTION verify.people_tier_price_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
            RAISE EXCEPTION 'verify.people_tier_price is append-only (% refused): set a new price instead', TG_OP USING ERRCODE = 'restrict_violation';
        END $$;
        CREATE TRIGGER people_tier_price_append_only BEFORE UPDATE OR DELETE ON verify.people_tier_price FOR EACH ROW EXECUTE FUNCTION verify.people_tier_price_append_only();
    """)


def downgrade() -> None:
    _run("""
        DROP TABLE verify.people_tier_price;
        DROP FUNCTION verify.people_tier_price_append_only();
    """)
