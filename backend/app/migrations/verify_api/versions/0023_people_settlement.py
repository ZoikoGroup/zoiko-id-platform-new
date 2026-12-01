"""The monthly settlement of identity-verification checks above the minimum (30 Nov 2026).

Revision ID: verify_api_0023
Revises: verify_api_0022
Create Date: 2026-11-30

A company pays its plan's monthly minimum up front. At the end of a month an operator runs the settlement: each company with a plan is charged what its month came to beyond what it already
paid. One row per company and month records the checks counted, the price and minimum it was settled at, the amount charged and how the charge ended, so a month is never charged twice and a
failed charge can be tried again. The operator may READ every company's plans (to find who to settle); every write is still limited to the company's own rows by tenant isolation.
"""

from zid_platform.migrations import execute_script as _run

revision = "verify_api_0023"
down_revision = "verify_api_0022"
branch_labels = None
depends_on = None

TENANT = "tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid"
OPERATOR = "current_setting('app.verify_api_scope', true) = 'operator'"


def upgrade() -> None:
    _run(f"""
        CREATE POLICY operator_read ON verify.people_subscription FOR SELECT USING ({OPERATOR});
        CREATE TABLE verify.people_settlement (
            settlement_id    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            tenant_id        uuid NOT NULL,
            subscription_id  uuid NOT NULL REFERENCES verify.people_subscription (subscription_id),
            month            date NOT NULL CHECK (extract(day FROM month) = 1),
            tier             text NOT NULL,
            currency         text NOT NULL CHECK (currency ~ '^[A-Z]{{3}}$'),
            charge           numeric(18, 6) NOT NULL,
            minimum_monthly  numeric(18, 2) NOT NULL,
            checks           integer NOT NULL CHECK (checks >= 0),
            usage_amount     numeric(18, 2) NOT NULL CHECK (usage_amount >= 0),
            prepaid          numeric(18, 2) NOT NULL CHECK (prepaid >= 0),
            amount_due       numeric(18, 2) NOT NULL CHECK (amount_due >= 0),
            status           text NOT NULL CHECK (status IN ('NOTHING_DUE', 'PAID', 'FAILED')),
            payment_ref      text,
            failure_code     text,
            attempts         integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
            created_by       uuid NOT NULL,
            created_at       timestamptz NOT NULL DEFAULT now(),
            settled_at       timestamptz,
            UNIQUE (tenant_id, month)
        );
        CREATE UNIQUE INDEX people_settlement_payment_once ON verify.people_settlement (payment_ref) WHERE payment_ref IS NOT NULL;
        ALTER TABLE verify.people_settlement ENABLE ROW LEVEL SECURITY;
        ALTER TABLE verify.people_settlement FORCE ROW LEVEL SECURITY;
        CREATE POLICY tenant_isolation ON verify.people_settlement USING ({TENANT}) WITH CHECK ({TENANT});
        CREATE POLICY operator_read ON verify.people_settlement FOR SELECT USING ({OPERATOR});
    """)


def downgrade() -> None:
    _run("""
        DROP TABLE verify.people_settlement;
        DROP POLICY operator_read ON verify.people_subscription;
    """)
