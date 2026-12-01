# CR-181: What an API-bound agent may hold is the deployment's choice

Status: built 1 Dec 2026 (uncommitted at the time of writing). Owner instruction: design API-bound agents to work with all tools. Sign-off item: `docs/signoff/entitlements-owner-pack.md` item 25.

**Problem.** An agent bound to an API client could hold only tools that read or can be undone, at risk class 1 or below (CR-093, CR-094; AG3-T03). The finance agent holds `payments.release` (risk 3, external transaction, needs a mandate and a person's approval), so binding it failed with `API_AGENT_TOOL_NOT_ALLOWED`, and an agent without a container image had no other way to be active.

**Change.** `ZID_API_AGENT_TOOL_CEILING` (default **`low`**) chooses what an API-bound agent may hold:
- `low`: exactly as before.
- `all`: any registered tool.

It is applied at both places the cap was enforced: when the client is bound, and on every call at the tool gateway (the gateway's "the code behind an API client is unproven" check). The setting is read by the cell and the worker.

**What stays, because lifting the cap removes only the cap.** On every call the gateway still checks the agent's whole chain, that the tool is registered and listed, that a tool with a side effect has a mandate (and its reservation), that a tool that cannot be undone has a person's approval bound to the exact call, the governance gates, the policy decision, and it issues a single-use grant bound to the arguments. The attestation an API client can show stays capped at level 1: a key proves a key, never the code. A leaked key therefore does not let anyone release money by itself: each such call still needs a mandate and a person.

**What is new.**
- When an agent is bound with a tool the default cap would have refused, the audit trail records `agent_registry.api_high_risk_tools_accepted` with the tool ids, so a reviewer can see what was accepted on trust in a key.
- The binding view and the console describe the real limit for the deployment (the panel after binding shows the exact one).
- The cell logs a warning at start-up while the ceiling is `all`.

**Cost.** This reverses the decision recorded in CR-094 that the cap stays at risk class 1 until the Security owner answers section C of the API-agent decision pack. It is therefore off by default and listed for Security as owner pack item 25. The local rehearsal stack turns it on (`deploy/local-prod/.env`, git-ignored).

**Tests.** `test_api_agents.py` (the rule, and that it returns to the default), and in `test_api_agents_pg.py` the default refusal, the binding accepted and recorded with the ceiling lifted, the gateway still refusing the money tool without a mandate (and an ordinary read unaffected), and the refusal back after the ceiling returns to `low`. The existing API-agent tests are unchanged.
