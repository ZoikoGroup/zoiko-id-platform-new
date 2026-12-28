"""How many identity providers and SCIM connections each plan includes (product owner, 27 December 2026; CR-199).

Revision ID: commercial_0053
Revises: commercial_0052
Create Date: 2026-12-27

Developer and Launch: none. Business: 1 of each. Scale: 2 of each. Enterprise: by contract (unchanged). The counts are hard limits in `enforce` mode. Before this, SSO was an add-on on Launch,
1 on Business and 3 on Scale, and SCIM was an add-on on every self-serve plan, which nobody could buy online.
"""

from zid_platform.migrations import execute_script as _run

revision = "commercial_0053"
down_revision = "commercial_0052"
branch_labels = None
depends_on = None

# (capability, plan) -> (mode, included count): read by the test that pins the Estate against the record
CHANGED = {
    ("saml_sso", "LAUNCH"): ("NONE", None),
    ("scim", "LAUNCH"): ("NONE", None),
    ("saml_sso", "BUSINESS"): ("INCLUDED", 1),
    ("scim", "BUSINESS"): ("INCLUDED", 1),
    ("saml_sso", "SCALE"): ("INCLUDED", 2),
    ("scim", "SCALE"): ("INCLUDED", 2),
}
SSO_INCLUDED = {"LAUNCH": 0, "BUSINESS": 1, "SCALE": 2}
BEFORE = {
    ("saml_sso", "LAUNCH"): ("ADD_ON", None),
    ("scim", "LAUNCH"): ("ADD_ON", None),
    ("saml_sso", "BUSINESS"): ("INCLUDED", 1),
    ("scim", "BUSINESS"): ("ADD_ON", None),
    ("saml_sso", "SCALE"): ("INCLUDED", 3),
    ("scim", "SCALE"): ("ADD_ON", None),
}


def _set(rows: dict[tuple[str, str], tuple[str, int | None]], sso: dict[str, int]) -> None:
    parts = [
        f"UPDATE commercial.plan_capability SET mode = '{mode}', included_count = {'NULL' if count is None else count} "
        f"WHERE capability_key = '{capability}' AND plan_code = '{plan}';"
        for (capability, plan), (mode, count) in rows.items()
    ]
    parts += [
        f"UPDATE commercial.plan SET sso_included = {n} WHERE plan_code = '{plan}';"
        for plan, n in sso.items()
    ]
    _run("\n".join(parts))


def upgrade() -> None:
    _set(CHANGED, SSO_INCLUDED)


def downgrade() -> None:
    _set(BEFORE, {"LAUNCH": 0, "BUSINESS": 1, "SCALE": 3})
