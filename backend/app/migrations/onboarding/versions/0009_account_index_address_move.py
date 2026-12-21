"""The account index follows a confirmed change of sign-in email (CR-199).

Revision ID: onboarding_0009
Revises: onboarding_0008
Create Date: 2026-12-21

The account index (keyed address hash to account) was written once, at sign-up. When a person later confirmed a new security email, the
contact record moved but the index did not, so signing in or recovering with the new address found no account and the old address still did.

A confirmed change now re-points the person's one index row at the new address. That is an UPDATE of the address hash alone, allowed only
while the transaction carries the mark `app.registration_email_move` (the runtime role has no DELETE, so the row is never removed and
rewritten). Any change to another column, any update without the mark, and every delete except the governed erasure of 0007 are still refused.
"""

from zid_platform.migrations import execute_script as _run

revision = "onboarding_0009"
down_revision = "onboarding_0008"
branch_labels = None
depends_on = None


def upgrade() -> None:
    _run("""
        CREATE OR REPLACE FUNCTION platform.registration_account_guard() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
            IF TG_OP = 'DELETE' AND coalesce(current_setting('app.registration_erasure', true), '') = 'on' THEN
                RETURN OLD;
            END IF;
            IF TG_OP = 'UPDATE'
               AND coalesce(current_setting('app.registration_email_move', true), '') = 'on'
               AND (NEW.tenant_id, NEW.account_tenant_id, NEW.account_principal_id, NEW.country, NEW.created_at)
                   IS NOT DISTINCT FROM
                   (OLD.tenant_id, OLD.account_tenant_id, OLD.account_principal_id, OLD.country, OLD.created_at) THEN
                RETURN NEW;
            END IF;
            RAISE EXCEPTION 'the account index is append-only; only the erasure of the account, or a confirmed change of its address, changes a row'
                USING ERRCODE = 'check_violation';
        END $$;
    """)


def downgrade() -> None:
    _run("""
        CREATE OR REPLACE FUNCTION platform.registration_account_guard() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
            IF TG_OP = 'DELETE' AND coalesce(current_setting('app.registration_erasure', true), '') = 'on' THEN
                RETURN OLD;
            END IF;
            RAISE EXCEPTION 'the account index is append-only; only the erasure of the account removes a row'
                USING ERRCODE = 'check_violation';
        END $$;
    """)
