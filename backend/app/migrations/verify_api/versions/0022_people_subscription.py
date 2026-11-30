"""A company's identity-verification plan, paid up front on Stripe (30 Nov 2026).

Revision ID: verify_api_0022
Revises: verify_api_0021
Create Date: 2026-11-30

A company chooses Essentials, Business or Advanced and pays that plan's monthly minimum on Stripe's hosted page. The row copies the price it was chosen at (the per-check price and the
minimum), so a later operator change never reprices a company that already paid: it keeps the price it signed. A row is PENDING_PAYMENT until Stripe confirms exactly that amount, then
ACTIVE, and a newer plan supersedes the older one (SUPERSEDED). Nothing switches on because a page was reached, only because the payment was confirmed. A company has at most one ACTIVE
plan and at most one waiting for payment per tier. Usage above the minimum is a separate monthly settlement, not modelled here.
"""

from zid_platform.migrations import execute_script as _run

revision = "verify_api_0022"
down_revision = "verify_api_0021"
branch_labels = None
depends_on = None

TENANT = "tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid"


def upgrade() -> None:
    _run(f"""
        CREATE TABLE verify.people_subscription (
            subscription_id  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            tenant_id        uuid NOT NULL,
            tier             text NOT NULL CHECK (tier IN ('essentials', 'business', 'advanced')),
            currency         text NOT NULL CHECK (currency ~ '^[A-Z]{{3}}$'),
            charge           numeric(18, 6) NOT NULL CHECK (charge > 0),
            minimum_monthly  numeric(18, 2) NOT NULL CHECK (minimum_monthly >= 0),
            status           text NOT NULL DEFAULT 'PENDING_PAYMENT' CHECK (status IN ('PENDING_PAYMENT', 'ACTIVE', 'SUPERSEDED', 'CANCELLED')),
            session_id       text,
            payment_ref      text,
            amount_minor     bigint,
            created_by       uuid NOT NULL,
            created_at       timestamptz NOT NULL DEFAULT now(),
            activated_at     timestamptz,
            ended_at         timestamptz,
            CHECK (status <> 'ACTIVE' OR (activated_at IS NOT NULL AND ended_at IS NULL))
        );
        CREATE UNIQUE INDEX people_subscription_one_active ON verify.people_subscription (tenant_id) WHERE status = 'ACTIVE';
        CREATE UNIQUE INDEX people_subscription_one_waiting ON verify.people_subscription (tenant_id, tier) WHERE status = 'PENDING_PAYMENT';
        CREATE UNIQUE INDEX people_subscription_payment_once ON verify.people_subscription (payment_ref) WHERE payment_ref IS NOT NULL;
        ALTER TABLE verify.people_subscription ENABLE ROW LEVEL SECURITY;
        ALTER TABLE verify.people_subscription FORCE ROW LEVEL SECURITY;
        CREATE POLICY tenant_isolation ON verify.people_subscription USING ({TENANT}) WITH CHECK ({TENANT});
    """)


def downgrade() -> None:
    _run("""
        DROP TABLE verify.people_subscription;
    """)
