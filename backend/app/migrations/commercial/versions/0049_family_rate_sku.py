"""A rate line can price one SKU inside a family (ZID-COM-PRC-001: 36 SKUs in 16 service families).

Revision ID: commercial_0049
Revises: commercial_0048
Create Date: 2026-12-24

Until now a rate line was one price per (family, payer country, billing period). The price directive prices several things inside one family (credential issuing and credential
checking are both VC, the three identity checks are all IDV), so a line may now name its SKU. `sku` is '' for the family-level lines that already exist and that the public estimator
reads; a line with a SKU is read by the SKU price list. Everything else is unchanged: the same card, the same three signatures, the same immutability once active.
"""

from zid_platform.migrations import execute_script as _run

revision = "commercial_0049"
down_revision = "commercial_0048"
branch_labels = None
depends_on = None


def upgrade() -> None:
    _run("""
        ALTER TABLE commercial.family_rate
            ADD COLUMN sku text NOT NULL DEFAULT '' CHECK (sku = '' OR sku ~ '^[A-Z][A-Z0-9-]{2,15}$');
        ALTER TABLE commercial.family_rate DROP CONSTRAINT family_rate_pkey;
        ALTER TABLE commercial.family_rate ADD PRIMARY KEY (card_id, family, country, period, sku);
    """)


def downgrade() -> None:
    _run("""
        DELETE FROM commercial.family_rate WHERE sku <> '';
        ALTER TABLE commercial.family_rate DROP CONSTRAINT family_rate_pkey;
        ALTER TABLE commercial.family_rate ADD PRIMARY KEY (card_id, family, country, period);
        ALTER TABLE commercial.family_rate DROP COLUMN sku;
    """)
