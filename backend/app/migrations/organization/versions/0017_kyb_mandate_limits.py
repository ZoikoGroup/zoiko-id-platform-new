"""Mandate limits, exact-terms binding and the use ledger (ZID-CP-WF06 07.07 and 08.2, KYB+08).

Revision ID: organization_0017
Revises: organization_0016
Create Date: 2026-11-25

kyb_mandate gains a per-use ceiling, a cumulative cap and its currency, and `terms_hash`: the SHA-256 of its exact terms. A co-signature records the
terms hash it was given, so it counts only for those exact terms (an edited amount or another delegate is a different hash). kyb_mandate_use is
the ledger of allowed uses: one row per idempotency key, reserved under a lock on the mandate, so concurrent calls can never exceed the cap.
"""

from zid_platform.migrations import execute_script as _run

revision = "organization_0017"
down_revision = "organization_0016"
branch_labels = None
depends_on = None

RULE = "(tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)"


def upgrade() -> None:
    _run(f"""
        ALTER TABLE org.kyb_mandate ADD COLUMN max_each_minor bigint CHECK (max_each_minor > 0);
        ALTER TABLE org.kyb_mandate ADD COLUMN max_cumulative_minor bigint CHECK (max_cumulative_minor > 0);
        ALTER TABLE org.kyb_mandate ADD COLUMN currency text CHECK (currency ~ '^[A-Z]{{3}}$');
        ALTER TABLE org.kyb_mandate ADD COLUMN terms_hash text CHECK (terms_hash ~ '^[0-9a-f]{{64}}$');
        ALTER TABLE org.kyb_mandate ADD CONSTRAINT kyb_mandate_money CHECK (
            (max_each_minor IS NULL AND max_cumulative_minor IS NULL) = (currency IS NULL)
            AND (max_each_minor IS NULL OR max_cumulative_minor IS NULL OR max_each_minor <= max_cumulative_minor));
        CREATE FUNCTION org.kyb_mandate_terms_guard() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
            IF ROW(NEW.max_each_minor, NEW.max_cumulative_minor, NEW.currency, NEW.terms_hash, NEW.authority_document_id, NEW.signers_required)
               IS DISTINCT FROM ROW(OLD.max_each_minor, OLD.max_cumulative_minor, OLD.currency, OLD.terms_hash, OLD.authority_document_id, OLD.signers_required) THEN
                RAISE EXCEPTION 'a mandate''s terms never change' USING ERRCODE = 'check_violation';
            END IF;
            RETURN NEW;
        END $$;
        CREATE TRIGGER kyb_mandate_terms_guard BEFORE UPDATE ON org.kyb_mandate FOR EACH ROW EXECUTE FUNCTION org.kyb_mandate_terms_guard();
        ALTER TABLE org.kyb_mandate_cosign ADD COLUMN terms_hash text CHECK (terms_hash ~ '^[0-9a-f]{{64}}$');

        CREATE TABLE org.kyb_mandate_use (
            use_id           uuid PRIMARY KEY,
            tenant_id        uuid NOT NULL,
            mandate_id       uuid NOT NULL REFERENCES org.kyb_mandate (mandate_id),
            action           text NOT NULL,
            amount_minor     bigint CHECK (amount_minor > 0),
            currency         text,
            resource         text,
            idempotency_key  text NOT NULL CHECK (length(idempotency_key) BETWEEN 8 AND 128),
            used_at          timestamptz NOT NULL,
            UNIQUE (mandate_id, idempotency_key)
        );
        CREATE FUNCTION org.kyb_mandate_use_guard() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
            RAISE EXCEPTION 'the mandate use ledger is append-only' USING ERRCODE = 'check_violation';
        END $$;
        CREATE TRIGGER kyb_mandate_use_append_only BEFORE UPDATE OR DELETE ON org.kyb_mandate_use FOR EACH ROW EXECUTE FUNCTION org.kyb_mandate_use_guard();
        ALTER TABLE org.kyb_mandate_use ENABLE ROW LEVEL SECURITY;
        ALTER TABLE org.kyb_mandate_use FORCE ROW LEVEL SECURITY;
        CREATE POLICY tenant_isolation ON org.kyb_mandate_use USING {RULE} WITH CHECK {RULE};
    """)


def downgrade() -> None:
    _run("""
        DROP TABLE org.kyb_mandate_use;
        DROP FUNCTION org.kyb_mandate_use_guard();
        ALTER TABLE org.kyb_mandate_cosign DROP COLUMN terms_hash;
        DROP TRIGGER kyb_mandate_terms_guard ON org.kyb_mandate;
        DROP FUNCTION org.kyb_mandate_terms_guard();
        ALTER TABLE org.kyb_mandate DROP CONSTRAINT kyb_mandate_money;
        ALTER TABLE org.kyb_mandate DROP COLUMN terms_hash, DROP COLUMN currency, DROP COLUMN max_cumulative_minor, DROP COLUMN max_each_minor;
    """)
