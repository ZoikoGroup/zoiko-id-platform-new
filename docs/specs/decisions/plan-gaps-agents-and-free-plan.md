# Plan gaps: agents, free plan, platform plans (24 Dec 2026)

Status: ENGINEERING DECISIONS, for the owners to confirm. Each one says what was decided, why, and what changing it would take. None of them changes a number that a signed record or the price directive already fixes.

## 1. Infrastructure Starter has no agent identities: keep

- Source: ZID-ENG-DEC-008 puts agent and workload identities at Business and above. Migration `commercial_0047` encodes it (`agent_identity`: Developer sandbox, Starter not included, Professional 5, Scale 25, Enterprise by contract). `test_agent_plan_gates_pg.py` pins it.
- Starter keeps service (machine) identities through `agent_principal`, so a Starter company can still run its own machine clients.
- A Starter company that tries to add an agent identity is refused with "Your plan does not include this", and the Ask for an upgrade button offers Professional.
- To change it: the owners amend the record, then a migration sets `agent_identity` for LAUNCH (for example METERED with a count of 2) and the pinned tests change in the same commit.

## 2. Starter's 10,000 decisions against the free plan's 50,000: keep

- Source: the directive defines Infrastructure Starter as 299 a month with 10,000 policy decisions included, and 0.03 for each one above.
- The free Developer plan is a sandbox with a hard cap and no overage. Starter is a production plan that can go past 10,000 at 0.03 each, so the two are not the same kind of allowance.
- We do not cut the free allowance: that would take something away from existing free companies.
- To change it: owners decide whether the free plan's decisions are lowered, or the Starter pitch states the difference.

## 3. Free plan has 0 machine-to-machine grants: keep

- Source: the plan values in the Estate (section 6 of the record), pinned by `test_seed_matches_the_proposal_and_nothing_is_priced_until_approved`.
- Grants are a production meter. The free plan is for trying the platform with people sign-in, passkeys and policy decisions.
- To change it: owners set `m2m_grants_included` for DEVELOPER (a small sandbox number such as 1,000 a month would be enough to try an API-bound agent) and the pinned Estate test changes with it.

## 4. Cap of 2 running agents per company: keep, and say so

- It is the company's own governed safety limit (`QuotaLimits.running_agents_per_tenant`), raised by the company through its governance baseline with approval.
- A plan only ever tightens a company's limits, never loosens them. Tying the cap to the plan's included agents would let a purchase raise a safety limit without the company's own approval.
- Consequence: a Professional company holds 5 agent identities but runs 2 at once until it raises its own cap. This is expected, and the plan page should say it.

## 5. Agent run limits: engineering defaults until Finance confirms

- `backend/config/entitlements/agent-run-limits.yaml` stays `ENGINEERING_DEFAULT`. Starter is empty because it has no agent identities (decision 1).
- To confirm: Commercial or Finance sets `status: CONFIRMED`, `confirmed_by` and `confirmed_on`.

## Built from these decisions

- The month's statement counts each ACTIVE governed agent as one `DELEG-AGT` a month at the live rate card price (0.50 in the US). The count comes from the machine module's port, so the commercial module never reads agent tables.

## 6. Production applications: limited by plan, not priced, Starter equals free: keep

- Limits today: Developer 1, Starter 1, Professional 2, Scale 3, Enterprise by contract. Only production applications count, across every kind together. Test applications are not limited by the plan.
- The directive has no SKU for an application or an environment (dedicated and sovereign environments are outside the standard list), so applications are limited by plan and never charged for. We do not invent a price.
- These numbers are the earlier plan values, kept when the plans moved to the directive. They are proposals until the owners confirm them. Starter allows the same single production application as the free plan; the first plan with 2 is Professional.
- At the limit the company sees "This needs a different plan" with the Ask for an upgrade button (`ENTITLEMENT_REQUIRED`, shown by the shared error view on the add application screen).
- To change it: owners confirm the numbers; a migration sets `production_environments` per plan and `test_commercial_pg.py` (the section 6 pins) changes with it.
