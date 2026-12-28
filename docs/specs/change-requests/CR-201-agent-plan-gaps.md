# CR-201 — Agent plan limits: closing four gaps

27 December 2026, owner instruction.

| Gap | Change |
|---|---|
| A free company could register any number of agents (the Estate marked Developer agent identities "sandbox", which allows and counts nothing) | commercial_0054 sets Developer to none |
| A Business company's agents could never call a tool: the baseline, signers and policy needed Scale | Baseline, naming signers, policy drafts, change requests and applying them are open to every plan with agents. Spending budgets stay with Scale |
| After a move to a smaller plan any agent could still be switched on | Activation is refused while the company holds more agents than the plan includes. Running agents are untouched |
| Two registrations at once could both take the last place | One lock per company while counting |
| Blueprints, tools and builds could be made without agents on the plan | Creating, approving and switching them on needs agents. Revoking, suspending and retiring never do |

A Scale-only consequence that remains: a tool call that costs money (including AI inference) needs a budget, so Business agents cannot make one.

## Still open
The access readiness run limits in `backend/config/commercial/agent-run-limits.yaml` are `ENGINEERING_DEFAULT`
and are enforced where agent plan enforcement is `enforce`. The file says they are to be approved before they
are enforced. Commercial and Finance need to confirm them.
