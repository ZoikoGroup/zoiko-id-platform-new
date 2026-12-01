# Access readiness agent: limits, emails and schedules (operator notes)

For the people who run a cell. Change record: CR-176. No secret belongs in this file.

## Switches

| Setting | Default | What it does |
|---|---|---|
| `ZID_ACCESS_READINESS_ENABLED` | off | The agent itself. Off: every route answers 404 and nothing runs. |
| `ZID_ACCESS_READINESS_SCHEDULES` | off | A setup may carry a schedule and the worker starts scheduled runs. Off: saving a schedule answers `SCHEDULES_DISABLED`, and the worker step does nothing. |
| `ZID_EMAIL_ENABLED_TEMPLATES` | per deployment | Add `ZID-EM-086` and `ZID-EM-161` (or `["*"]`) for the sponsor emails. A template not listed sends nothing. |

Turning schedules off later stops new scheduled runs at once; runs already queued still finish.

## Limits

A company sets them on the readiness page (Limits card) or with `PUT /v1/access-readiness/limits`. Empty means no limit.

| Limit | Counted over | What happens at the limit |
|---|---|---|
| Runs per day / per month | the last 24 hours / 30 days, for each agent | the run is a recorded DENIED run (`RUNS_PER_DAY_EXCEEDED` / `RUNS_PER_MONTH_EXCEEDED`) |
| Records per run | one run | the run reads fewer records; if more exist it says so and is incomplete |
| Proposals per run | one run | extra findings are counted (`proposals_held_back`), the run is incomplete, nothing is closed |
| Proposals waiting | the whole company | a new run is refused (`QUEUE_FULL`) until some are reviewed |
| Cost units per month | the month | always zero today: the agent makes no paid call |

Every refusal carries `BUDGET_POLICY_DENY` and the specific reason, and the sponsor is told. The suggested numbers on the page (4, 60, 500, 25, 200) are a starting point only.

## Schedules

A schedule is chosen in the setup wizard (Runtime step, "How often"): every day, every week on one day, or every month on one day from 1 to 28, at a time in UTC. Nothing runs more often than daily.

- It is part of what an independent person approves. Changing it returns the setup to a draft; it needs a new dry run and a new approval.
- Each due slot starts one run, started by the system principal `access-readiness-scheduler`, through the same checks as a manual run. After downtime there is one catch-up run, not one per missed slot.
- Pausing the setup, an emergency stop, a suspended or expired agent or an inactive sponsor each end in a recorded DENIED run (or no run when the setup is not approved).
- Three scheduled runs in a row that end denied or failed pause the schedule and raise a mandatory inbox alert. A person looks at the runs, then presses Resume (`POST /v1/access-readiness/agents/{id}/schedule:resume`). Missed slots are not replayed, and the failures before the resume are not counted again.

## Emails to the sponsor

| Event | Template | Sent to |
|---|---|---|
| A run ended with proposals waiting | `ZID-EM-161` | the agent's sponsor |
| A run was denied by policy or a limit, or failed | `ZID-EM-086` | the agent's sponsor |

A cancelled run, a clean run and a run with no proposals send nothing. If the sponsor is not an active person, the Owner role is told instead. The email holds a run reference and a count only; the detail stays behind sign-in. A failed send never changes a run.

## Database

Migrations `access_readiness_0004` (limits), `0005` (schedules), `0006` (read grants) and `0007` (the runner's claim and facts) are additive. Run the usual `migrate` step before starting the new cell and worker images.

## The separate runner

By default a queued run is executed by the worker (`ZID_ACCESS_READINESS_RUNNER=inprocess`). With `service` the worker leaves the queue alone and a separate runner process claims runs over the API (CR-179).

| Setting | Default | What it does |
|---|---|---|
| `ZID_ACCESS_READINESS_RUNNER` | `inprocess` | `service` hands the queue to the runner |
| `ZID_ACCESS_READINESS_RUNNER_MIN_ATTESTATION` | 1 | the attestation level the runner's agent must hold (use 2 where an attestor verifies its image) |
| `ZID_ACCESS_READINESS_RUNNER_LEASE_SECONDS` | 300 | how long a claim lasts without a heartbeat before the cell takes the run back |
| `ZID_ACCESS_READINESS_RUNNER_MAX_RUN_SECONDS` | 1800 | the longest a run may hold its credential in all; the credential lasts five minutes at a time and each heartbeat renews it up to this ceiling |

The runner needs only `ZID_RUNNER_CELL_URL`, `ZID_RUNNER_TOKEN_FILE` (the agent's access token, re-read before every call) and `ZID_RUNNER_AGENT_ID`. It has no database setting. In the local-prod stack: put the token in `deploy/local-prod/.env.runner-token` (ignored by git), set `ZID_RUNNER_AGENT_ID` and `ZID_ACCESS_READINESS_RUNNER=service`, then `docker compose --profile runner up -d access-readiness-runner`.

- A runner that is not the attested agent gets 403 (`RUNNER_NOT_AGENT`, `RUNNER_NOT_ATTESTED`) and the run stays queued.
- The runner asks for a grant for each kind it reads and presents it with the read; a read without the right grant is refused (403, `READ_GRANT_*`). Heartbeats renew the run's credential up to the ceiling above.
- A claim whose runner stops heartbeating is taken back once and queued again, and the second loss fails the run (`RUNNER_LOST`) and tells the sponsor.
- The cell recomputes every result from what it served. A result that differs fails the run (`RESULT_MISMATCH`) and writes nothing.
- If no runner is running in `service` mode, queued runs wait; nothing runs in the worker. Switch back to `inprocess` to run them there.

## Small teams: reviewing and activating your own agent

By default nobody in an agent's chain (sponsor, operator, publisher, registrant) may record its security review or activate it. A company with only an Owner and an Admin, both in that chain, can then never finish an agent. `ZID_AGENT_SMALL_TEAM_REVIEW=true` (default false; CR-180) lets the one Owner or Admin do both while the company has no other Owner or Admin outside the chain. Add a second one and the ordinary rule applies again at once. Each use is written into the review's note (`[independence waived: ...]`) and the audit trail (`agent_registry.independence_waived`). In the local-prod stack it is set in `deploy/local-prod/.env` and passed through `docker-compose.yml`.

## API-bound agents and risky tools

By default an agent bound to an API client may hold only tools that read or can be undone, at risk class 1 or below. `ZID_API_AGENT_TOOL_CEILING=all` (default `low`; CR-181) lets it hold any registered tool, including ones that move money. Lifting the cap removes only the cap: such a call still needs a mandate, a person's approval for the exact call where it cannot be undone, the policy decision and the argument-bound grant. Binding an agent with a tool the default cap would refuse is recorded as `agent_registry.api_high_risk_tools_accepted`. In the local-prod stack it is set in `deploy/local-prod/.env` and passed through `docker-compose.yml`.
