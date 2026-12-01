# CR-180: A small-team waiver for the agent security review and activation

Status: built 1 Dec 2026 (uncommitted at the time of writing). Owner instruction: the company has only an Owner and an Admin, both in the finance agent's chain, so nobody could review or activate it. Sign-off item: `docs/signoff/entitlements-owner-pack.md` item 24.

**Problem.** The registry refuses the sponsor, operator, publisher and registrant of an agent from recording its security review or activating it (CR-142, ZID-AG-WF-002 section 04). A company whose only Owner and only Admin are both in that chain can never meet the rule. The finance agent hit exactly this: the Owner was its publisher, the Admin was its sponsor, operator and registrant, and four attempts to record the review were refused (403).

**Change.** A deployment switch, `ZID_AGENT_SMALL_TEAM_REVIEW` (default **off**), lets the one Owner or Admin of such a company record the security review and activate an agent they answer for. It is narrow on purpose:
- It applies only while the company has **no Owner or Admin outside the agent's chain**, read live at that moment. When a second Owner or Admin exists, the ordinary rule applies again at once.
- The person must still **hold the Owner or Admin role**. A chain member without that role is refused as before.
- It changes only the security review and activation. Approving a build or a release, and every other gate, are untouched; a revoked or retired agent is still refused.
- **Each use is written down:** the review's own note gains "[independence waived: the company has no other Owner or Admin]", and an audit record `agent_registry.independence_waived` is added.
- Off, the behaviour is exactly as before (the earlier tests pass unchanged).

**What it costs.** For such a company the security review is no longer independent: the person who runs the agent may be the person who signs it off. That is the trade the owners chose for a two-person company; adding a second Owner or Admin outside the agent's chain restores the independence automatically.

**Where.** `domain/agents.py` (`independent_reviewer_exists`, the `independence_waived` argument), `application/agents.py` (the live check, the note and the audit record), `tenant` ports (`role_holders`), the attest and activate routes, the setting, and `deploy/local-prod` (variable defaulting to false; this stack's local `.env` turns it on).

**Tests.** `test_agent_activation_independence.py` (pure rules), `test_agent_small_team_review_pg.py` (refused with the switch off; refused for a chain member without the role; allowed and noted and audited while alone; refused again once a second Admin exists; the independent Admin reviews normally), and the existing registry lifecycle test, unchanged.

**The guided page.** The agent detail call now carries `independence_waiver_available`, computed live for the person asking: true only when they are in the agent's chain, the waiver is on and no Owner or Admin exists outside the chain. The guided access readiness setup page uses it to offer the security review and the switch-on to that one person (with the plain words that the review will be noted as not independent) instead of hiding both; for everyone else it behaves as before. The agent's own page never hid the button; the server decides in every case.

**Not changed.** Nothing about builds, releases or the other gates.
