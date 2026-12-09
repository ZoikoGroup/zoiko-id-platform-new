"""Payables, phase 1 (CR-190): the company payables policy, the bill lifecycle, its append-only history and people's approvals.

Revision ID: machine_0019
Revises: machine_0018
Create Date: 2026-12-08

A bill now moves PENDING -> AWAITING_APPROVAL (people) or APPROVED (an agent inside the company's band and its mandate), can be held, rejected
or have its approval voided before payment, and later is SCHEDULED and PAID (phase 4). Every change is a row in `agent.payable_bill_event`, which
cannot be changed or deleted. A person's approval is a row in `agent.payable_bill_approval`: two different people for a bill above the
two-person band. `vendor_key` and `reference_key` are normalised so "INV-1001" and "inv 1001" from "Acme Ltd" and "ACME Limited" are the same bill.
All tables are tenant-scoped under row-level security.
"""

import re
import unicodedata

import sqlalchemy as sa
from alembic import op
from zid_platform.migrations import execute_script as _run

revision = "machine_0019"
down_revision = "machine_0018"
# Makes `vendor_key` and `reference_key` NOT NULL right after this migration adds and backfills them, widens the status CHECK, and replaces the
# vendor reference unique constraint with one on the normalised keys. No data is dropped. The previous application version cannot add a bill
# without the new keys, so the platform image and this migration go out together (the single-cell local and production deployments do).
CONTRACT_APPROVED = "CR-190"
branch_labels = None
depends_on = None


NEW_TABLES = (
    "payables_policy",
    "payable_bill_event",
    "payable_bill_approval",
)  # row-level security for each new table
_SUFFIXES = frozenset(
    {
        "ltd", "limited", "llc", "llp", "inc", "incorporated", "corp", "corporation", "co", "company", "plc", "pvt", "private", "gmbh", "ag",
        "sa", "sas", "sarl", "bv", "nv", "pty", "pte", "srl", "spa", "oy", "ab", "as", "kk", "the",
    }
)  # fmt: skip


def _name_key(name: str) -> str:
    """Frozen copy of the payables rule as it stood at this revision (a migration never imports the code it migrates for)."""
    folded = unicodedata.normalize("NFKC", name).casefold()
    words = "".join(ch if unicodedata.category(ch)[0] in "LMN" else " " for ch in folded).split()
    core = [w for w in words if w not in _SUFFIXES]
    return " ".join(core or words)


def _reference_key(reference: str) -> str:
    key = re.sub(r"[^A-Za-z0-9]+", "", reference).upper()
    return key or " ".join(reference.split()).upper()


def upgrade() -> None:
    _run("""
        CREATE TABLE agent.payables_policy (
            tenant_id               uuid PRIMARY KEY,
            currency                text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
            agent_limit             numeric(18,2) NOT NULL CHECK (agent_limit >= 0),
            two_person_limit        numeric(18,2) NOT NULL CHECK (two_person_limit >= 0),
            duplicate_window_days   integer NOT NULL CHECK (duplicate_window_days BETWEEN 0 AND 365),
            match_tolerance_pct     numeric(5,2) NOT NULL CHECK (match_tolerance_pct BETWEEN 0 AND 50),
            bank_hold_hours         integer NOT NULL CHECK (bank_hold_hours BETWEEN 0 AND 720),
            auto_run_agent_id       uuid,
            auto_run_mandate_id     uuid,
            auto_run_represented_id uuid,
            auto_run_enabled_by     uuid,
            version                 integer NOT NULL DEFAULT 1,
            updated_by              uuid NOT NULL,
            updated_at              timestamptz NOT NULL DEFAULT now(),
            CHECK (two_person_limit >= agent_limit),
            CHECK ((auto_run_agent_id IS NULL) = (auto_run_mandate_id IS NULL))
        );

        ALTER TABLE agent.payable_bill NO FORCE ROW LEVEL SECURITY;
        ALTER TABLE agent.payable_bill DROP CONSTRAINT payable_bill_status_check;
        ALTER TABLE agent.payable_bill DROP CONSTRAINT payable_bill_check;
        ALTER TABLE agent.payable_bill DROP CONSTRAINT payable_bill_tenant_id_vendor_reference_key;
        ALTER TABLE agent.payable_bill
            ADD COLUMN vendor_key            text,
            ADD COLUMN reference_key         text,
            ADD COLUMN supplier_id           uuid,
            ADD COLUMN description           text CHECK (description IS NULL OR char_length(description) <= 500),
            ADD COLUMN issue_date            date,
            ADD COLUMN due_date              date,
            ADD COLUMN subtotal              numeric(18,2) CHECK (subtotal IS NULL OR subtotal >= 0),
            ADD COLUMN tax_amount            numeric(18,2) CHECK (tax_amount IS NULL OR tax_amount >= 0),
            ADD COLUMN cost_centre           text CHECK (cost_centre IS NULL OR char_length(cost_centre) <= 80),
            ADD COLUMN po_id                 uuid,
            ADD COLUMN document_id           uuid,
            ADD COLUMN source                text NOT NULL DEFAULT 'MANUAL' CHECK (source IN ('MANUAL', 'UPLOAD', 'API')),
            ADD COLUMN checks                jsonb NOT NULL DEFAULT '[]'::jsonb,
            ADD COLUMN approvals_needed      smallint NOT NULL DEFAULT 1 CHECK (approvals_needed IN (1, 2)),
            ADD COLUMN approval_round        integer NOT NULL DEFAULT 1 CHECK (approval_round >= 1),
            ADD COLUMN held_from             text,
            ADD COLUMN hold_reason           text CHECK (hold_reason IS NULL OR char_length(hold_reason) <= 500),
            ADD COLUMN recommended_by        uuid,
            ADD COLUMN recommended_action_id uuid,
            ADD COLUMN recommended_at        timestamptz,
            ADD COLUMN approved_by_type      text CHECK (approved_by_type IS NULL OR approved_by_type IN ('AGENT', 'HUMAN')),
            ADD COLUMN closed_by             uuid,
            ADD COLUMN closed_at             timestamptz,
            ADD COLUMN close_reason          text CHECK (close_reason IS NULL OR char_length(close_reason) <= 500),
            ADD COLUMN version               integer NOT NULL DEFAULT 1,
            ADD COLUMN updated_at            timestamptz NOT NULL DEFAULT now();
        UPDATE agent.payable_bill SET approved_by_type = CASE WHEN status = 'APPROVED' THEN 'AGENT' END;
    """)
    bind = op.get_bind()
    for bill_id, vendor, reference in bind.execute(
        sa.text("SELECT bill_id, vendor, reference FROM agent.payable_bill")
    ).all():
        bind.execute(
            sa.text(
                "UPDATE agent.payable_bill SET vendor_key = :v, reference_key = :r WHERE bill_id = :b"
            ),
            {"v": _name_key(vendor), "r": _reference_key(reference), "b": bill_id},
        )
    _run("""
        ALTER TABLE agent.payable_bill ALTER COLUMN vendor_key SET NOT NULL, ALTER COLUMN reference_key SET NOT NULL;
        ALTER TABLE agent.payable_bill ADD CONSTRAINT payable_bill_status_check CHECK (status IN
            ('DRAFT', 'PENDING', 'ON_HOLD', 'AWAITING_APPROVAL', 'APPROVED', 'REJECTED', 'VOIDED', 'SCHEDULED', 'PAID'));
        ALTER TABLE agent.payable_bill ADD CONSTRAINT payable_bill_approved_check CHECK (
            status NOT IN ('APPROVED', 'SCHEDULED', 'PAID')
            OR (approved_by IS NOT NULL AND approved_at IS NOT NULL AND approved_by_type IS NOT NULL));
        ALTER TABLE agent.payable_bill ADD CONSTRAINT payable_bill_agent_action_check CHECK (
            approved_by_type IS DISTINCT FROM 'AGENT' OR approved_action_id IS NOT NULL);
        ALTER TABLE agent.payable_bill ADD CONSTRAINT payable_bill_hold_check CHECK ((status = 'ON_HOLD') = (held_from IS NOT NULL));
        CREATE UNIQUE INDEX payable_bill_unique_reference ON agent.payable_bill (tenant_id, vendor_key, reference_key)
            WHERE status NOT IN ('REJECTED');
        CREATE INDEX payable_bill_status ON agent.payable_bill (tenant_id, status, created_at DESC);
        CREATE INDEX payable_bill_supplier_amount ON agent.payable_bill (tenant_id, vendor_key, amount, created_at DESC);

        CREATE TABLE agent.payable_bill_event (
            event_id     uuid PRIMARY KEY,
            tenant_id    uuid NOT NULL,
            bill_id      uuid NOT NULL REFERENCES agent.payable_bill (bill_id),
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
        CREATE INDEX payable_bill_event_bill ON agent.payable_bill_event (bill_id, at);
        CREATE FUNCTION agent.payable_bill_event_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
            RAISE EXCEPTION 'bill history is append-only' USING ERRCODE = 'check_violation';
        END;
        $$;
        CREATE TRIGGER payable_bill_event_no_change BEFORE UPDATE OR DELETE ON agent.payable_bill_event
            FOR EACH ROW EXECUTE FUNCTION agent.payable_bill_event_immutable();

        CREATE TABLE agent.payable_bill_approval (
            bill_id      uuid NOT NULL REFERENCES agent.payable_bill (bill_id),
            tenant_id    uuid NOT NULL,
            approver     uuid NOT NULL,
            round        integer NOT NULL,
            decision_id  text,
            at           timestamptz NOT NULL DEFAULT now(),
            PRIMARY KEY (bill_id, round, approver)
        );

        INSERT INTO agent.payable_bill_event (event_id, tenant_id, bill_id, event, from_status, to_status, actor, actor_type, action_id, data, at)
            SELECT gen_random_uuid(), tenant_id, bill_id, 'ADDED', NULL, 'PENDING', created_by, 'HUMAN', NULL, '{"backfill": true}'::jsonb, created_at
            FROM agent.payable_bill;
        INSERT INTO agent.payable_bill_event (event_id, tenant_id, bill_id, event, from_status, to_status, actor, actor_type, action_id, data, at)
            SELECT gen_random_uuid(), tenant_id, bill_id, 'APPROVED', 'PENDING', 'APPROVED', approved_by, 'AGENT', approved_action_id, '{"backfill": true}'::jsonb, approved_at
            FROM agent.payable_bill WHERE status = 'APPROVED';
        ALTER TABLE agent.payable_bill FORCE ROW LEVEL SECURITY;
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
    # the old table knew only PENDING bills and bills an agent approved: a person's approval goes back to PENDING, nothing fails
    _run("""
        DROP TABLE agent.payable_bill_approval;
        DROP TABLE agent.payable_bill_event;
        DROP FUNCTION agent.payable_bill_event_immutable();
        DROP TABLE agent.payables_policy;
        DROP INDEX agent.payable_bill_unique_reference;
        DROP INDEX agent.payable_bill_status;
        DROP INDEX agent.payable_bill_supplier_amount;
        ALTER TABLE agent.payable_bill DROP CONSTRAINT payable_bill_status_check;
        ALTER TABLE agent.payable_bill DROP CONSTRAINT payable_bill_approved_check;
        ALTER TABLE agent.payable_bill DROP CONSTRAINT payable_bill_agent_action_check;
        ALTER TABLE agent.payable_bill DROP CONSTRAINT payable_bill_hold_check;
        ALTER TABLE agent.payable_bill NO FORCE ROW LEVEL SECURITY;
        DELETE FROM agent.payable_bill WHERE status NOT IN ('PENDING', 'APPROVED', 'AWAITING_APPROVAL', 'ON_HOLD');
        UPDATE agent.payable_bill SET status = 'PENDING', approved_by = NULL, approved_at = NULL, approved_on_behalf_of = NULL
            WHERE status <> 'APPROVED' OR approved_action_id IS NULL;
        ALTER TABLE agent.payable_bill
            DROP COLUMN vendor_key, DROP COLUMN reference_key, DROP COLUMN supplier_id, DROP COLUMN description, DROP COLUMN issue_date,
            DROP COLUMN due_date, DROP COLUMN subtotal, DROP COLUMN tax_amount, DROP COLUMN cost_centre, DROP COLUMN po_id, DROP COLUMN document_id,
            DROP COLUMN source, DROP COLUMN checks, DROP COLUMN approvals_needed, DROP COLUMN approval_round, DROP COLUMN held_from, DROP COLUMN hold_reason,
            DROP COLUMN recommended_by, DROP COLUMN recommended_action_id, DROP COLUMN recommended_at, DROP COLUMN approved_by_type,
            DROP COLUMN closed_by, DROP COLUMN closed_at, DROP COLUMN close_reason, DROP COLUMN version, DROP COLUMN updated_at;
        ALTER TABLE agent.payable_bill ADD CONSTRAINT payable_bill_status_check CHECK (status IN ('PENDING', 'APPROVED'));
        ALTER TABLE agent.payable_bill ADD CONSTRAINT payable_bill_check
            CHECK ((status = 'APPROVED') = (approved_by IS NOT NULL AND approved_at IS NOT NULL AND approved_action_id IS NOT NULL));
        ALTER TABLE agent.payable_bill ADD CONSTRAINT payable_bill_tenant_id_vendor_reference_key UNIQUE (tenant_id, vendor, reference);
        ALTER TABLE agent.payable_bill FORCE ROW LEVEL SECURITY;
    """)
