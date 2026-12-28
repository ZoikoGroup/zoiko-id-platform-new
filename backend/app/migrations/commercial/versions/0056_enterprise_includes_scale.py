"""Enterprise includes everything Scale includes, with no counted limit (28 December 2026).

Revision ID: commercial_0056
Revises: commercial_0055
Create Date: 2026-12-27

The Estate marked most Enterprise capabilities CONTRACT: off until somebody records a grant. A company that accepted an operator's Enterprise price got no grant, so it could do less than it could on
Business (it could not even approve a new agent). The accepted price is the contract. Dedicated region and the operational SLA stay by contract, because Scale does not include them either.
"""

from zid_platform.migrations import execute_script as _run

revision = "commercial_0056"
down_revision = "commercial_0055"
branch_labels = None
depends_on = None


def upgrade() -> None:
    _run(
        "UPDATE commercial.plan_capability e SET mode = s.mode, included_count = NULL FROM commercial.plan_capability s "
        "WHERE e.plan_code = 'ENTERPRISE' AND e.mode = 'CONTRACT' AND s.plan_code = 'SCALE' AND s.capability_key = e.capability_key AND s.mode IN ('INCLUDED', 'METERED');"
    )


def downgrade() -> None:
    _run(
        "UPDATE commercial.plan_capability SET mode = 'CONTRACT', included_count = NULL WHERE plan_code = 'ENTERPRISE' AND capability_key IN "
        "('agent_identity', 'agent_principal', 'audit_export', 'consent_receipts', 'credential_issue_verify', 'human_iam', 'passkeys_mfa', 'policy_engine', 'saml_sso', 'scim');"
    )
