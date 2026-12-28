"""Identity-verification plan prices by market, and the tax charged with them (ZID-COM-PRC-001 V1.0, 18 December 2026).

Revision ID: verify_api_0030
Revises: verify_api_0029
Create Date: 2026-12-26

Each tier now has one price in each of the directive's ten markets: Essentials the standard check (IDV-STD) with the Essentials minimum, Business the enhanced check (IDV-ENH) with the
Business minimum, Advanced the compliance check (IDV-CMP). The directive has no Advanced minimum: it is the earlier 299 USD times the directive's market constant. Prices are net of tax.
A plan and a settlement keep the payer's country and the tax charged. An operator changes a price as before (a new row).
"""

from zid_platform.migrations import execute_script as _run

revision = "verify_api_0030"
down_revision = "verify_api_0029"
branch_labels = None
depends_on = None


def upgrade() -> None:
    _run("""
        ALTER TABLE verify.people_tier_price ADD COLUMN market text NOT NULL DEFAULT 'US' CHECK (market ~ '^[A-Z]{2}$');
        CREATE INDEX people_tier_price_market ON verify.people_tier_price (market, tier, created_at DESC);
        SELECT set_config('app.verify_api_scope', 'operator', true);
        INSERT INTO verify.people_tier_price (tier, market, currency, charge, minimum_monthly, note) VALUES
            ('essentials', 'US', 'USD', 0.95, 49.00, 'ZID-COM-PRC-001 V1.0'),
            ('business', 'US', 'USD', 1.45, 149.00, 'ZID-COM-PRC-001 V1.0'),
            ('advanced', 'US', 'USD', 1.85, 299.00, 'ZID-COM-PRC-001 V1.0'),
            ('essentials', 'UK', 'GBP', 0.76, 39.20, 'ZID-COM-PRC-001 V1.0'),
            ('business', 'UK', 'GBP', 1.16, 119.20, 'ZID-COM-PRC-001 V1.0'),
            ('advanced', 'UK', 'GBP', 1.48, 239.20, 'ZID-COM-PRC-001 V1.0'),
            ('essentials', 'EU', 'EUR', 0.90, 46.55, 'ZID-COM-PRC-001 V1.0'),
            ('business', 'EU', 'EUR', 1.38, 141.55, 'ZID-COM-PRC-001 V1.0'),
            ('advanced', 'EU', 'EUR', 1.76, 284.05, 'ZID-COM-PRC-001 V1.0'),
            ('essentials', 'IN', 'INR', 85.50, 4410.00, 'ZID-COM-PRC-001 V1.0'),
            ('business', 'IN', 'INR', 130.50, 13410.00, 'ZID-COM-PRC-001 V1.0'),
            ('advanced', 'IN', 'INR', 166.50, 26910.00, 'ZID-COM-PRC-001 V1.0'),
            ('essentials', 'CA', 'CAD', 1.33, 68.60, 'ZID-COM-PRC-001 V1.0'),
            ('business', 'CA', 'CAD', 2.03, 208.60, 'ZID-COM-PRC-001 V1.0'),
            ('advanced', 'CA', 'CAD', 2.59, 418.60, 'ZID-COM-PRC-001 V1.0'),
            ('essentials', 'ZA', 'ZAR', 17.10, 882.00, 'ZID-COM-PRC-001 V1.0'),
            ('business', 'ZA', 'ZAR', 26.10, 2682.00, 'ZID-COM-PRC-001 V1.0'),
            ('advanced', 'ZA', 'ZAR', 33.30, 5382.00, 'ZID-COM-PRC-001 V1.0'),
            ('essentials', 'KE', 'KES', 123.50, 6370.00, 'ZID-COM-PRC-001 V1.0'),
            ('business', 'KE', 'KES', 188.50, 19370.00, 'ZID-COM-PRC-001 V1.0'),
            ('advanced', 'KE', 'KES', 240.50, 38870.00, 'ZID-COM-PRC-001 V1.0'),
            ('essentials', 'NG', 'NGN', 1425.00, 73500.00, 'ZID-COM-PRC-001 V1.0'),
            ('business', 'NG', 'NGN', 2175.00, 223500.00, 'ZID-COM-PRC-001 V1.0'),
            ('advanced', 'NG', 'NGN', 2775.00, 448500.00, 'ZID-COM-PRC-001 V1.0'),
            ('essentials', 'AU', 'AUD', 1.47, 75.95, 'ZID-COM-PRC-001 V1.0'),
            ('business', 'AU', 'AUD', 2.25, 230.95, 'ZID-COM-PRC-001 V1.0'),
            ('advanced', 'AU', 'AUD', 2.87, 463.45, 'ZID-COM-PRC-001 V1.0'),
            ('essentials', 'SG', 'SGD', 1.28, 66.15, 'ZID-COM-PRC-001 V1.0'),
            ('business', 'SG', 'SGD', 1.96, 201.15, 'ZID-COM-PRC-001 V1.0'),
            ('advanced', 'SG', 'SGD', 2.50, 403.65, 'ZID-COM-PRC-001 V1.0');
        SELECT set_config('app.verify_api_scope', '', true);
        ALTER TABLE verify.people_subscription ADD COLUMN country text, ADD COLUMN tax_amount numeric(18, 2) NOT NULL DEFAULT 0 CHECK (tax_amount >= 0), ADD COLUMN tax_code text;
        ALTER TABLE verify.people_settlement ADD COLUMN tax_amount numeric(18, 2) NOT NULL DEFAULT 0 CHECK (tax_amount >= 0), ADD COLUMN tax_code text;
    """)


def downgrade() -> None:
    _run("""
        ALTER TABLE verify.people_settlement DROP COLUMN tax_amount, DROP COLUMN tax_code;
        ALTER TABLE verify.people_subscription DROP COLUMN country, DROP COLUMN tax_amount, DROP COLUMN tax_code;
        DROP INDEX verify.people_tier_price_market;
        ALTER TABLE verify.people_tier_price DROP COLUMN market;
    """)
