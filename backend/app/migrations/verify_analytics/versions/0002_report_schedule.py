"""Scheduled reports (ZID-CPS-WF-02 07.10 item 03).

va_schedule  a recurring report: its owner, purpose, interval, sensitivity, recipients (members of this organization only, never an email
             address), delivery (the console only) and a required expiry. Each run freezes a snapshot and leaves a single-use export for every
             recipient who still holds export access then.
va_export    gains `schedule_id`, and its token may be unset until the recipient asks for one.
"""

from zid_platform.migrations import execute_script as _run

revision = "verify_analytics_0002"
down_revision = "verify_analytics_0001"
branch_labels = None
depends_on = None

RULE = "(tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)"


def upgrade() -> None:
    _run(f"""
        CREATE TABLE metering.va_schedule (
            schedule_id  uuid PRIMARY KEY,
            tenant_id    uuid NOT NULL,
            owner        uuid NOT NULL,
            purpose      text NOT NULL CHECK (length(purpose) BETWEEN 3 AND 200),
            interval     text NOT NULL CHECK (interval IN ('DAILY', 'WEEKLY', 'MONTHLY')),
            sensitivity  text NOT NULL CHECK (sensitivity IN ('INTERNAL', 'CONFIDENTIAL')),
            format       text NOT NULL CHECK (format IN ('csv', 'json')),
            timezone     text NOT NULL,
            market       text CHECK (market ~ '^[A-Z]{{2}}$'),
            recipients   uuid[] NOT NULL CHECK (cardinality(recipients) BETWEEN 1 AND 20),
            delivery     text NOT NULL DEFAULT 'CONSOLE' CHECK (delivery = 'CONSOLE'),
            created_at   timestamptz NOT NULL,
            expires_at   timestamptz NOT NULL,
            next_run_at  timestamptz NOT NULL,
            last_run_at  timestamptz,
            stopped_at   timestamptz,
            stopped_by   uuid,
            CHECK (expires_at > created_at AND expires_at <= created_at + interval '366 days')
        );
        CREATE INDEX va_schedule_due ON metering.va_schedule (next_run_at) WHERE stopped_at IS NULL;
        ALTER TABLE metering.va_schedule ENABLE ROW LEVEL SECURITY;
        ALTER TABLE metering.va_schedule FORCE ROW LEVEL SECURITY;
        CREATE POLICY tenant_isolation ON metering.va_schedule USING {RULE} WITH CHECK {RULE};
        ALTER TABLE metering.va_export ADD COLUMN schedule_id uuid REFERENCES metering.va_schedule (schedule_id);
        ALTER TABLE metering.va_export ALTER COLUMN token_hash DROP NOT NULL;
    """)


def downgrade() -> None:
    _run("""
        DELETE FROM metering.va_export WHERE schedule_id IS NOT NULL;
        ALTER TABLE metering.va_export ALTER COLUMN token_hash SET NOT NULL;
        ALTER TABLE metering.va_export DROP COLUMN schedule_id;
        DROP TABLE metering.va_schedule;
    """)
