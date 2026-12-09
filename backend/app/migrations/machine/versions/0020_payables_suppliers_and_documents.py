"""Payables, phase 2 (CR-190): the supplier register, bank detail changes confirmed by a second person, and uploaded bill documents.

Revision ID: machine_0020
Revises: machine_0019
Create Date: 2026-12-08

Bank details are sealed with the tenant's key (`bank_sealed`); only a mask and a keyed fingerprint are kept in clear, so two suppliers paid to one
account can be found without reading either. A change is a row in `agent.supplier_bank_change` that a second person confirms; the supplier then
carries a hold during which an agent may not approve its bills. An uploaded bill is kept sealed (`agent.payable_document`), scanned first, and
what OCR read is kept beside it for the person who confirms the draft. All tenant-scoped under row-level security.
"""

from zid_platform.migrations import execute_script as _run

revision = "machine_0020"
down_revision = "machine_0019"
branch_labels = None
depends_on = None


NEW_TABLES = (
    "supplier",
    "supplier_bank_change",
    "payable_document",
)  # row-level security for each new table


def upgrade() -> None:
    _run("""
        CREATE TABLE agent.supplier (
            supplier_id         uuid PRIMARY KEY,
            tenant_id           uuid NOT NULL,
            name                text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 160),
            name_key            text NOT NULL,
            country             text CHECK (country IS NULL OR country ~ '^[A-Z]{2}$'),
            registration_number text CHECK (registration_number IS NULL OR char_length(registration_number) <= 64),
            tax_id              text CHECK (tax_id IS NULL OR char_length(tax_id) <= 64),
            email               text CHECK (email IS NULL OR char_length(email) <= 254),
            status              text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'BLOCKED')),
            block_reason        text CHECK (block_reason IS NULL OR char_length(block_reason) <= 500),
            verified            boolean NOT NULL DEFAULT false,
            verification_ref    text CHECK (verification_ref IS NULL OR char_length(verification_ref) <= 200),
            verified_by         uuid,
            verified_at         timestamptz,
            bank_sealed         text,
            bank_masked         text,
            bank_fingerprint    text,
            bank_country        text,
            bank_confirmed_at   timestamptz,
            bank_hold_until     timestamptz,
            created_by          uuid NOT NULL,
            created_at          timestamptz NOT NULL DEFAULT now(),
            updated_at          timestamptz NOT NULL DEFAULT now(),
            version             integer NOT NULL DEFAULT 1,
            UNIQUE (tenant_id, name_key),
            CHECK (verified = (verified_by IS NOT NULL AND verified_at IS NOT NULL AND verification_ref IS NOT NULL)),
            CHECK ((bank_sealed IS NULL) = (bank_fingerprint IS NULL)),
            CHECK ((status = 'BLOCKED') = (block_reason IS NOT NULL))
        );
        CREATE INDEX supplier_bank_fingerprint ON agent.supplier (tenant_id, bank_fingerprint) WHERE bank_fingerprint IS NOT NULL;

        CREATE TABLE agent.supplier_bank_change (
            change_id        uuid PRIMARY KEY,
            tenant_id        uuid NOT NULL,
            supplier_id      uuid NOT NULL REFERENCES agent.supplier (supplier_id),
            status           text NOT NULL DEFAULT 'REQUESTED' CHECK (status IN ('REQUESTED', 'CONFIRMED', 'REJECTED', 'CANCELLED')),
            new_sealed       text NOT NULL,
            new_masked       text NOT NULL,
            new_fingerprint  text NOT NULL,
            new_country      text NOT NULL,
            reason           text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 1 AND 500),
            requested_by     uuid NOT NULL,
            requested_at     timestamptz NOT NULL DEFAULT now(),
            decided_by       uuid,
            decided_at       timestamptz,
            decision_reason  text CHECK (decision_reason IS NULL OR char_length(decision_reason) <= 500),
            CHECK ((status = 'REQUESTED') = (decided_by IS NULL)),
            CHECK (decided_by IS NULL OR decided_by <> requested_by OR status = 'CANCELLED')
        );
        CREATE UNIQUE INDEX supplier_bank_change_open ON agent.supplier_bank_change (supplier_id) WHERE status = 'REQUESTED';

        CREATE TABLE agent.payable_document (
            document_id   uuid PRIMARY KEY,
            tenant_id     uuid NOT NULL,
            file_name     text NOT NULL CHECK (char_length(file_name) BETWEEN 1 AND 200),
            content_type  text NOT NULL CHECK (content_type IN ('application/pdf', 'image/png', 'image/jpeg')),
            size_bytes    integer NOT NULL CHECK (size_bytes BETWEEN 1 AND 10485760),
            sha256        text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
            scan_state    text NOT NULL CHECK (scan_state IN ('CLEAN')),
            scanner       text NOT NULL,
            content       bytea NOT NULL,
            wrapped_dek   bytea NOT NULL,
            kek_id        text NOT NULL,
            kek_version   integer NOT NULL,
            ocr_engine    text,
            ocr_text      text CHECK (ocr_text IS NULL OR char_length(ocr_text) <= 20000),
            ocr_fields    jsonb NOT NULL DEFAULT '{}'::jsonb,
            uploaded_by   uuid NOT NULL,
            uploaded_at   timestamptz NOT NULL DEFAULT now(),
            UNIQUE (tenant_id, sha256)
        );

        ALTER TABLE agent.payable_bill ADD CONSTRAINT payable_bill_supplier_fk FOREIGN KEY (supplier_id) REFERENCES agent.supplier (supplier_id);
        ALTER TABLE agent.payable_bill ADD CONSTRAINT payable_bill_document_fk FOREIGN KEY (document_id) REFERENCES agent.payable_document (document_id);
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
        ALTER TABLE agent.payable_bill DROP CONSTRAINT payable_bill_document_fk;
        ALTER TABLE agent.payable_bill DROP CONSTRAINT payable_bill_supplier_fk;
        DROP TABLE agent.payable_document;
        DROP TABLE agent.supplier_bank_change;
        DROP TABLE agent.supplier;
    """)
