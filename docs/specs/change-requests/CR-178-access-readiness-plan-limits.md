# CR-178: Plan limits on the access readiness agent

Status: built 1 Dec 2026 (uncommitted). Follows CR-176 (company limits). Owner decisions: items 16 to 20 of `docs/signoff/entitlements-owner-pack.md`.

**Problem.** A plan set how many agent identities a company could have, but nothing in the plan set how much the access readiness agent could do. The limits of CR-176 are the company's own settings.

**Change.** `config/entitlements/agent-run-limits.yaml` gives each plan limits on runs a day, runs a month, proposals a run and proposals waiting (Developer 1 / 10 / 10 / 25, Launch none because it has no agent identities, Business 4 / 60 / 25 / 200, Scale 24 / 600 / 100 / 1000, Enterprise none: by contract). The file is validated on load (known plans, known limits, whole numbers above zero) and reports `ENGINEERING_DEFAULT` until it names who confirmed it and when; a deployed cell logs a warning at start-up, as it does for the request allowances. A plan limit tightens the company's own limits (the stricter wins) and never loosens them. It follows the other plan quantities: only in `enforce` mode does a run over a plan limit become a recorded DENIED run (`BUDGET_POLICY_DENY`, the specific reason, and `PLAN_LIMIT` when the company's own limits would not have refused it). In `shadow` it is logged (`plan shadow denial`) and the run goes ahead. `GET /v1/access-readiness/limits` now also returns `plan`: the plan, its numbers, whether they count now and the confirmation status.

**Tests.** `test_agent_run_limits.py` (file validation, tightening), and in `test_access_readiness_limits_pg.py` the shadow and enforce behaviour and the company-limit-first case.

**Not changed.** Enforcement stays `shadow`; `band_matrix_enforcement` stays REPORT_ONLY; no meter or price was added. Billing API requests or extra retention needs the owners' rulings (items 17 and 18), and the 43 differences between the plan table and the record are laid out for ruling in `docs/signoff/entitlements-differences-for-ruling.md`.
