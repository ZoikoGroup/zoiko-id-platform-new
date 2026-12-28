"""Platform plans follow the price directive: Launch is Infrastructure Starter, Business is Infrastructure Professional, Scale is arranged by contract.

Revision ID: commercial_0050
Revises: commercial_0049
Create Date: 2026-12-24

ZID-COM-PRC-001 sells two infrastructure options: Starter at 299 a month with 10,000 policy decisions included, and Professional at 999 a month with 100,000 included. The plan codes stay
(LAUNCH, BUSINESS) because entitlements, orders and limits refer to them; only the name, the fee on the plan and the included decisions change. SCALE is taken off sale (published = false):
it is no longer priced in the directive, a company already on it keeps it, and it is arranged by contract like Enterprise.

Every other limit (people, sign-ins, machine grants, SSO, applications, support) keeps today's value. The directive does not state them, so they are proposals until the owners confirm them in
the console. The prices themselves live in a price book: approve a new price book with ZID-BASE 299 on LAUNCH and 999 on BUSINESS and ZID-PDP at 300 per 10,000 (0.03 each) on LAUNCH and
100 per 10,000 (0.01 each) on BUSINESS. This migration cannot do that, because an approved price book is frozen and needs its own approvals.
"""

from zid_platform.migrations import execute_script as _run

revision = "commercial_0050"
down_revision = "commercial_0049"
branch_labels = None
depends_on = None


def upgrade() -> None:
    _run("""
        UPDATE commercial.plan SET label = 'Infrastructure Starter', platform_fee = 299, policy_decisions_included = 10000 WHERE plan_code = 'LAUNCH';
        UPDATE commercial.plan SET label = 'Infrastructure Professional', platform_fee = 999, policy_decisions_included = 100000 WHERE plan_code = 'BUSINESS';
        UPDATE commercial.plan SET published = false WHERE plan_code = 'SCALE';
    """)


def downgrade() -> None:
    _run("""
        UPDATE commercial.plan SET label = 'Launch', platform_fee = 299, policy_decisions_included = 500000 WHERE plan_code = 'LAUNCH';
        UPDATE commercial.plan SET label = 'Business', platform_fee = 1499, policy_decisions_included = 5000000 WHERE plan_code = 'BUSINESS';
        UPDATE commercial.plan SET published = true WHERE plan_code = 'SCALE';
    """)
