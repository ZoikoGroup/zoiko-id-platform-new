"""Company registers the built-in agent tools act on: vendor bills to approve and purchase requests.

Revision ID: machine_0017
Revises: machine_0016
Create Date: 2026-12-03

`invoices.approve` marks a vendor bill APPROVED; `purchases.create` records a purchase request. Neither moves money. Both name the agent action
(the signed tool action) that did it, so every change traces to a grant, a decision and a receipt. Tenant-scoped under row-level security.
"""

from zid_platform.migrations import execute_script as _run

revision = "machine_0017"
down_revision = "machine_0016"
branch_labels = None
depends_on = None


def upgrade() -> None:
    _run("""
        CREATE TABLE agent.payable_bill (
            bill_id         uuid PRIMARY KEY,
            tenant_id       uuid NOT NULL,
            vendor          text NOT NULL CHECK (char_length(btrim(vendor)) BETWEEN 1 AND 160),
            reference       text NOT NULL CHECK (char_length(btrim(reference)) BETWEEN 1 AND 80),
            amount          numeric(18,2) NOT NULL CHECK (amount > 0),
            currency        text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
            status          text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED')),
            created_by      uuid NOT NULL,
            created_at      timestamptz NOT NULL DEFAULT now(),
            approved_by     uuid,
            approved_on_behalf_of uuid,
            approved_action_id uuid,
            approved_at     timestamptz,
            UNIQUE (tenant_id, vendor, reference),
            CHECK ((status = 'APPROVED') = (approved_by IS NOT NULL AND approved_at IS NOT NULL AND approved_action_id IS NOT NULL))
        );
        CREATE TABLE agent.purchase_request (
            request_id      uuid PRIMARY KEY,
            tenant_id       uuid NOT NULL,
            vendor          text NOT NULL CHECK (char_length(btrim(vendor)) BETWEEN 1 AND 160),
            description     text NOT NULL CHECK (char_length(btrim(description)) BETWEEN 1 AND 500),
            amount          numeric(18,2) NOT NULL CHECK (amount > 0),
            currency        text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
            status          text NOT NULL DEFAULT 'REQUESTED' CHECK (status IN ('REQUESTED')),
            requested_by    uuid NOT NULL,
            on_behalf_of    uuid,
            mandate_id      uuid,
            action_id       uuid NOT NULL UNIQUE,
            created_at      timestamptz NOT NULL DEFAULT now()
        );
        CREATE INDEX payable_bill_tenant ON agent.payable_bill (tenant_id, created_at DESC);
        CREATE INDEX purchase_request_tenant ON agent.purchase_request (tenant_id, created_at DESC);
        ALTER TABLE agent.payable_bill ENABLE ROW LEVEL SECURITY;
        ALTER TABLE agent.payable_bill FORCE ROW LEVEL SECURITY;
        CREATE POLICY tenant_isolation ON agent.payable_bill
            USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
            WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
        ALTER TABLE agent.purchase_request ENABLE ROW LEVEL SECURITY;
        ALTER TABLE agent.purchase_request FORCE ROW LEVEL SECURITY;
        CREATE POLICY tenant_isolation ON agent.purchase_request
            USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
            WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
    """)


def downgrade() -> None:
    _run("DROP TABLE agent.purchase_request; DROP TABLE agent.payable_bill;")
