"""The customer's confirmation that it applied a decision revision, and the agreed deadline for it (Closure and Engineering Addendum, A02).

Revision ID: verify_api_0032
Revises: verify_api_0031
Create Date: 2026-12-29

- verify.api_receipt_requirement: for an application whose company agreed to confirm use, the deadline and the contract it rests on. One row per application; an operator sets it.
- verify.api_application_receipt: one row per distinct statement a customer's server made. Append-only, identifiers and codes only, no personal data. Quarantined statements are kept.
"""

from zid_platform.migrations import execute_script as _run

revision = "verify_api_0032"
down_revision = "verify_api_0031"
branch_labels = None
depends_on = None

TENANT = "tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid"
OPERATOR = "current_setting('app.verify_api_scope', true) = 'operator'"


def upgrade() -> None:
    _run(f"""
        CREATE TABLE verify.api_receipt_requirement (
            application_id       uuid PRIMARY KEY REFERENCES verify.api_application (application_id),
            tenant_id            uuid NOT NULL,
            confirm_within_hours integer NOT NULL CHECK (confirm_within_hours BETWEEN 1 AND 2160),
            contract_ref         text NOT NULL CHECK (char_length(contract_ref) BETWEEN 3 AND 200),
            set_by               uuid NOT NULL,
            required_since       timestamptz NOT NULL
        );
        ALTER TABLE verify.api_receipt_requirement ENABLE ROW LEVEL SECURITY;
        ALTER TABLE verify.api_receipt_requirement FORCE ROW LEVEL SECURITY;
        CREATE POLICY tenant_isolation ON verify.api_receipt_requirement USING ({TENANT}) WITH CHECK ({TENANT});
        CREATE POLICY verify_api_operator ON verify.api_receipt_requirement USING ({OPERATOR}) WITH CHECK ({OPERATOR});

        CREATE TABLE verify.api_application_receipt (
            receipt_id       uuid PRIMARY KEY,
            tenant_id        uuid NOT NULL,
            application_id   uuid NOT NULL REFERENCES verify.api_application (application_id),
            session_id       text NOT NULL,
            applied_revision integer NOT NULL CHECK (applied_revision >= 1),
            outcome          text NOT NULL CHECK (outcome IN ('APPLIED', 'FAILED')),
            disposition      text NOT NULL CHECK (disposition IN ('ACCEPTED', 'STALE', 'FUTURE_REVISION', 'UNKNOWN_EVENT', 'CONFLICT')),
            event_ref        uuid,
            applied_at       timestamptz NOT NULL,
            received_at      timestamptz NOT NULL,
            UNIQUE (application_id, session_id, applied_revision, outcome, disposition)
        );
        CREATE INDEX api_application_receipt_by_session ON verify.api_application_receipt (application_id, session_id, received_at);
        CREATE FUNCTION verify.api_receipt_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
            RAISE EXCEPTION 'verify.api_application_receipt is append-only (% refused)', TG_OP USING ERRCODE = 'restrict_violation';
        END $$;
        CREATE TRIGGER api_application_receipt_append_only BEFORE UPDATE OR DELETE ON verify.api_application_receipt
            FOR EACH ROW EXECUTE FUNCTION verify.api_receipt_append_only();
        ALTER TABLE verify.api_application_receipt ENABLE ROW LEVEL SECURITY;
        ALTER TABLE verify.api_application_receipt FORCE ROW LEVEL SECURITY;
        CREATE POLICY tenant_isolation ON verify.api_application_receipt USING ({TENANT}) WITH CHECK ({TENANT});
        CREATE POLICY verify_api_operator ON verify.api_application_receipt USING ({OPERATOR}) WITH CHECK ({OPERATOR});
    """)


def downgrade() -> None:
    _run("""
        DROP TABLE verify.api_application_receipt;
        DROP TABLE verify.api_receipt_requirement;
        DROP FUNCTION verify.api_receipt_append_only();
    """)
