"""Agent identities and agent governance as their own catalogue capabilities (30 Nov 2026), settling the agent rows of the Estate against the record.

Revision ID: commercial_0047
Revises: commercial_0046
Create Date: 2026-11-30

The record (ZID-ENG-DEC-008) says three different things about agents:
  service identities (M2M) management        Launch and above   (C2 to C5)
  agent / workload identities, agent mandates Business and above (C3 to C5)
  advanced agent governance / attestations   Scale and above    (C4, C5)
The Estate had ONE capability, `agent_principal` ("Agent and machine principals"), behind all of them, so it could not tell them apart: agent identities were METERED from Launch (one of the
"Estate more generous" differences in CR-045), no plan stated a number of agents, and the band matrix, which only reports until the owners switch it to ENFORCE, was the only thing that could separate
Business from Scale. CR-045 lets the owners settle a difference by changing the Estate. `agent_principal` is left exactly as it was (it still carries service identities and the `agent.principal` meter),
and two capabilities are added, with no SKU (nothing is priced or metered by them):

  agent_identity    Developer sandbox only, Launch not included, Business metered with 5 included, Scale metered with 25 included, Enterprise by contract (a signed order carries its count)
  agent_governance  Developer, Launch and Business not included, Scale and Enterprise included

The count is enforced in `enforce` mode (a count refuses at the cap). `capability-bands.yaml` maps the agent identity and mandate features to `agent_identity` and the governance feature to
`agent_governance`. The band matrix itself stays REPORT_ONLY: switching it to ENFORCE is reserved for the owners once every difference is ruled. The numbers are starting values for Commercial & Finance.
"""

from zid_platform.migrations import execute_script as _run

revision = "commercial_0047"
down_revision = "commercial_0046"
branch_labels = None
depends_on = None

PLANS = ("DEVELOPER", "LAUNCH", "BUSINESS", "SCALE", "ENTERPRISE")
# what this migration adds to the Estate (capability -> label and the mode of each plan), and the counts: read by the test that pins the Estate against the record, after the 0001 seed
ADDED = {
    "agent_identity": (
        "AI agent identities",
        ("SANDBOX", "NONE", "METERED", "METERED", "CONTRACT"),
    ),
    "agent_governance": (
        "Agent governance (policy, approvals, delegates, budgets)",
        ("NONE", "NONE", "NONE", "INCLUDED", "INCLUDED"),
    ),
}
COUNTS = {("agent_identity", "BUSINESS"): 5, ("agent_identity", "SCALE"): 25}


def upgrade() -> None:
    parts = []
    for key, (label, modes) in ADDED.items():
        parts.append(
            f"INSERT INTO commercial.capability (capability_key, label, released, sku_id) VALUES ('{key}', '{label}', true, NULL) ON CONFLICT (capability_key) DO NOTHING;"
        )
        for plan, mode in zip(PLANS, modes, strict=True):
            count = COUNTS.get((key, plan))
            parts.append(
                "INSERT INTO commercial.plan_capability (plan_code, capability_key, mode, included_count) "
                f"VALUES ('{plan}', '{key}', '{mode}', {'NULL' if count is None else count}) ON CONFLICT DO NOTHING;"
            )
    _run("\n".join(parts))


def downgrade() -> None:
    _run("""
        DELETE FROM commercial.plan_capability WHERE capability_key IN ('agent_identity', 'agent_governance');
        DELETE FROM commercial.capability WHERE capability_key IN ('agent_identity', 'agent_governance');
    """)
