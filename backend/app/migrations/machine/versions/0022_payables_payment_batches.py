"""Payables, phase 4 (CR-190): payment batches prepared from approved bills, released by a different person, exported for the company's bank.

Revision ID: machine_0022
Revises: machine_0021
Create Date: 2026-12-08

Nothing here moves money. A batch is prepared (by an agent through `payments.prepare`, or a person), released by another person who approved none
of its bills, exported as a bank file (ISO 20022 pain.001 or CSV) and marked paid when the company confirms the bank paid it. Each line keeps the
fingerprint of the supplier's account when the batch was prepared, so a bank change in between stops the release. The company's own paying account
is sealed in the payables policy. A bill is in at most one live batch. Tenant-scoped under row-level security.
"""

from zid_platform.migrations import execute_script as _run

revision = "machine_0022"
down_revision = "machine_0021"
branch_labels = None
depends_on = None


NEW_TABLES = ("payment_batch", "payment_item")  # row-level security for each new table


def upgrade() -> None:
    _run("""
        ALTER TABLE agent.payables_policy
            ADD COLUMN payer_sealed  text,
            ADD COLUMN payer_masked  text,
            ADD COLUMN payer_name    text CHECK (payer_name IS NULL OR char_length(payer_name) <= 140);

        CREATE TABLE agent.payment_batch (
            batch_id           uuid PRIMARY KEY,
            tenant_id          uuid NOT NULL,
            status             text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'RELEASED', 'EXPORTED', 'PAID', 'CANCELLED')),
            currency           text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
            total              numeric(18,2) NOT NULL CHECK (total > 0),
            bill_count         integer NOT NULL CHECK (bill_count >= 1),
            pay_on             date,
            prepared_by        uuid NOT NULL,
            prepared_by_type   text NOT NULL CHECK (prepared_by_type IN ('AGENT', 'HUMAN')),
            prepared_action_id uuid,
            prepared_at        timestamptz NOT NULL DEFAULT now(),
            released_by        uuid,
            released_at        timestamptz,
            release_decision   text,
            exported_format    text CHECK (exported_format IS NULL OR exported_format IN ('PAIN001', 'CSV')),
            exported_by        uuid,
            exported_at        timestamptz,
            export_sha256      text,
            paid_by            uuid,
            paid_at            timestamptz,
            bank_reference     text CHECK (bank_reference IS NULL OR char_length(bank_reference) <= 80),
            cancelled_by       uuid,
            cancelled_at       timestamptz,
            cancel_reason      text CHECK (cancel_reason IS NULL OR char_length(cancel_reason) <= 500),
            version            integer NOT NULL DEFAULT 1,
            CHECK (prepared_by_type = 'HUMAN' OR prepared_action_id IS NOT NULL),
            CHECK (released_by IS NULL OR released_by <> prepared_by),
            CHECK (status IN ('DRAFT', 'CANCELLED') OR (released_by IS NOT NULL AND released_at IS NOT NULL)),
            CHECK (status <> 'PAID' OR (paid_by IS NOT NULL AND paid_at IS NOT NULL))
        );
        CREATE INDEX payment_batch_tenant ON agent.payment_batch (tenant_id, prepared_at DESC);

        CREATE TABLE agent.payment_item (
            batch_id          uuid NOT NULL REFERENCES agent.payment_batch (batch_id),
            bill_id           uuid NOT NULL REFERENCES agent.payable_bill (bill_id),
            tenant_id         uuid NOT NULL,
            supplier_id       uuid NOT NULL REFERENCES agent.supplier (supplier_id),
            amount            numeric(18,2) NOT NULL CHECK (amount > 0),
            currency          text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
            bank_fingerprint  text NOT NULL,
            live              boolean NOT NULL DEFAULT true,
            PRIMARY KEY (batch_id, bill_id)
        );
        CREATE UNIQUE INDEX payment_item_one_live_batch ON agent.payment_item (bill_id) WHERE live;
    """)
    for table in NEW_TABLES:
        _run(f"""
            ALTER TABLE agent.{table} ENABLE ROW LEVEL SECURITY;
            ALTER TABLE agent.{table} FORCE ROW LEVEL SECURITY;
            CREATE POLICY tenant_isolation ON agent.{table}
                USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
                WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
        """)


def downgrade() -> None:
    _run("""
        DROP TABLE agent.payment_item;
        DROP TABLE agent.payment_batch;
        ALTER TABLE agent.payables_policy DROP COLUMN payer_sealed, DROP COLUMN payer_masked, DROP COLUMN payer_name;
    """)
