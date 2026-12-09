"""Payables, phase 3 (CR-190): a purchase request becomes a purchase order that moves, is received and is matched to bills.

Revision ID: machine_0021
Revises: machine_0020
Create Date: 2026-12-08

`agent.purchase_request` now carries its order life (REQUESTED, APPROVED, REJECTED, ORDERED, PARTLY_RECEIVED, RECEIVED, CLOSED, CANCELLED), the
supplier, the amount received so far, who approved it and the order number. A person may also raise one (requested_by_type HUMAN, no action).
`agent.purchase_order_event` is its append-only history. Tenant-scoped under row-level security.
"""

from zid_platform.migrations import execute_script as _run

revision = "machine_0021"
down_revision = "machine_0020"
branch_labels = None
depends_on = None


def upgrade() -> None:
    _run("""
        ALTER TABLE agent.purchase_request DROP CONSTRAINT purchase_request_status_check;
        ALTER TABLE agent.purchase_request ALTER COLUMN action_id DROP NOT NULL;
        ALTER TABLE agent.purchase_request
            ADD COLUMN requested_by_type text NOT NULL DEFAULT 'AGENT' CHECK (requested_by_type IN ('AGENT', 'HUMAN')),
            ADD COLUMN supplier_id       uuid REFERENCES agent.supplier (supplier_id),
            ADD COLUMN po_number         text CHECK (po_number IS NULL OR char_length(po_number) <= 40),
            ADD COLUMN received_amount   numeric(18,2) NOT NULL DEFAULT 0 CHECK (received_amount >= 0),
            ADD COLUMN approved_by       uuid,
            ADD COLUMN approved_at       timestamptz,
            ADD COLUMN decided_reason    text CHECK (decided_reason IS NULL OR char_length(decided_reason) <= 500),
            ADD COLUMN ordered_at        timestamptz,
            ADD COLUMN closed_at         timestamptz,
            ADD COLUMN version           integer NOT NULL DEFAULT 1,
            ADD COLUMN updated_at        timestamptz NOT NULL DEFAULT now();
        ALTER TABLE agent.purchase_request ADD CONSTRAINT purchase_request_status_check CHECK (status IN
            ('REQUESTED', 'APPROVED', 'REJECTED', 'ORDERED', 'PARTLY_RECEIVED', 'RECEIVED', 'CLOSED', 'CANCELLED'));
        ALTER TABLE agent.purchase_request ADD CONSTRAINT purchase_request_actor_check CHECK (
            requested_by_type = 'HUMAN' OR action_id IS NOT NULL);
        ALTER TABLE agent.purchase_request ADD CONSTRAINT purchase_request_approved_check CHECK (
            status IN ('REQUESTED', 'REJECTED', 'CANCELLED') OR (approved_by IS NOT NULL AND approved_at IS NOT NULL));
        CREATE UNIQUE INDEX purchase_request_po_number ON agent.purchase_request (tenant_id, po_number) WHERE po_number IS NOT NULL;
        ALTER TABLE agent.payable_bill ADD CONSTRAINT payable_bill_po_fk FOREIGN KEY (po_id) REFERENCES agent.purchase_request (request_id);

        CREATE TABLE agent.purchase_order_event (
            event_id     uuid PRIMARY KEY,
            tenant_id    uuid NOT NULL,
            request_id   uuid NOT NULL REFERENCES agent.purchase_request (request_id),
            event        text NOT NULL CHECK (event ~ '^[A-Z_]{3,40}$'),
            from_status  text,
            to_status    text NOT NULL,
            actor        uuid,
            actor_type   text NOT NULL CHECK (actor_type IN ('HUMAN', 'AGENT', 'SYSTEM')),
            action_id    uuid,
            reason       text CHECK (reason IS NULL OR char_length(reason) <= 500),
            data         jsonb NOT NULL DEFAULT '{}'::jsonb,
            at           timestamptz NOT NULL DEFAULT now()
        );
        CREATE INDEX purchase_order_event_request ON agent.purchase_order_event (request_id, at);
        CREATE TRIGGER purchase_order_event_no_change BEFORE UPDATE OR DELETE ON agent.purchase_order_event
            FOR EACH ROW EXECUTE FUNCTION agent.payable_bill_event_immutable();
        INSERT INTO agent.purchase_order_event (event_id, tenant_id, request_id, event, from_status, to_status, actor, actor_type, action_id, data, at)
            SELECT gen_random_uuid(), tenant_id, request_id, 'REQUESTED', NULL, 'REQUESTED', requested_by, 'AGENT', action_id, '{"backfill": true}'::jsonb, created_at
            FROM agent.purchase_request;

        ALTER TABLE agent.purchase_order_event ENABLE ROW LEVEL SECURITY;
        ALTER TABLE agent.purchase_order_event FORCE ROW LEVEL SECURITY;
        CREATE POLICY tenant_isolation ON agent.purchase_order_event
            USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
            WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
    """)


def downgrade() -> None:
    _run("""
        DROP TABLE agent.purchase_order_event;
        ALTER TABLE agent.payable_bill DROP CONSTRAINT payable_bill_po_fk;
        DROP INDEX agent.purchase_request_po_number;
        ALTER TABLE agent.purchase_request DROP CONSTRAINT purchase_request_approved_check;
        ALTER TABLE agent.purchase_request DROP CONSTRAINT purchase_request_actor_check;
        ALTER TABLE agent.purchase_request DROP CONSTRAINT purchase_request_status_check;
        ALTER TABLE agent.purchase_request NO FORCE ROW LEVEL SECURITY;
        DELETE FROM agent.purchase_request WHERE action_id IS NULL;
        UPDATE agent.purchase_request SET status = 'REQUESTED';
        ALTER TABLE agent.purchase_request
            DROP COLUMN requested_by_type, DROP COLUMN supplier_id, DROP COLUMN po_number, DROP COLUMN received_amount, DROP COLUMN approved_by,
            DROP COLUMN approved_at, DROP COLUMN decided_reason, DROP COLUMN ordered_at, DROP COLUMN closed_at, DROP COLUMN version, DROP COLUMN updated_at;
        ALTER TABLE agent.purchase_request ALTER COLUMN action_id SET NOT NULL;
        ALTER TABLE agent.purchase_request ADD CONSTRAINT purchase_request_status_check CHECK (status = 'REQUESTED');
        ALTER TABLE agent.purchase_request FORCE ROW LEVEL SECURITY;
    """)
