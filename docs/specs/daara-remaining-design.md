# Access readiness agent (DAARA): design of the remaining work

Status: built 1 Dec 2026 as CR-176 (items 1 to 3), CR-177 and CR-179 (items 4 and 5) and CR-178 (per-plan limits). Written as PROPOSED on 30 Nov 2026. It covers the five items that `daara-agent-design.md` section 18 lists as not built, except the AI provider, which is deliberately left out.

The agent today: `access_readiness` module, nine deterministic rules (`daara-rules/2`), runs started by a person (`mode = manual`), executed in the cell or worker process under a short-lived workload lease, proposals reviewed by a person. It never changes a right.

| # | Item | What exists now | What this design adds | Needs an owner decision |
|---|---|---|---|---|
| 1 | Sponsor email alerts | Alerts reach the in-console inbox only (`observe.py`, `notification.ports.raise_alert`). Email templates exist in the catalogue (`ZID-EM-082/086/087`) but none is wired to this agent | Two events and one template route, so the sponsor in person is emailed | D-A1 (digest or per run), D-A2 (fallback recipient) |
| 2 | Schedules | `start_run` refuses anything but `manual` (`MODE_NOT_ALLOWED`, runs.py) | A schedule that is part of the approved setup, a due-run worker step, catch-up and stop rules | D-B1 (allowed frequencies), D-B2 (default) |
| 3 | Quotas and spend caps | `usage.py` hook is asked before each step and permits everything (`no_thresholds`) | Real limits behind that hook, counters, a denial path with reasons | D-C1 (the numbers) |
| 4 | Separate attested runner | Runs in-process in the cell or worker under a lease | A runner service with its own attested identity that claims runs and posts signed results | D-D1 (hosting), D-D2 (attestation level) |
| 5 | Per-read gateway grant | Each read is authorised in-process (`authorize(READ_MANDATE, ...)`) and logged as a policy decision | Each read becomes a gateway call with a signed, single-use grant bound to its arguments | none beyond item 4 |

Order: 1 and 3 can be built now and independently. 2 needs 3 (a schedule without limits is a runaway). 4 is the largest; 5 depends on 4.

---

## 1. Sponsor alerts by email

**Goal.** The agent's sponsor, the person who answers for it, hears about two things without opening the console: a run that ended with proposals waiting for a person, and a run that stopped (policy drift, a denied step, a failure, an evidence-integrity problem).

**What exists.** `observe.py` raises two mandatory inbox alerts (`POLICY_DRIFT_ALERT`, `EVIDENCE_INTEGRITY_ALERT`) through `notification.ports.raise_alert`. The communication module sends email from bus events: `EVENT_ROUTES` maps an event name to `Route(template_id, audience, renderer)`, and an audience can be `role:OWNER` or `principal:<field in the event>`. The catalogue already holds `ZID-EM-086` (agent action blocked by policy, to the agent owner or risk team), `ZID-EM-082` (agent access suspended) and `ZID-EM-087` (human review required for an AI-agent action). `ZID_EMAIL_ENABLED_TEMPLATES` is the per-template switch; only a handful of the 160 templates are wired.

**Design.**
1. Two bus events, emitted through the outbox in the same transaction that ends the run (so an email is never sent for a run that did not commit):
   - `access_readiness.run.needs_review`: `{agent_id, agent_display_name, run_id, proposals_created, sponsor_principal_id}`. Emitted when a run ends `NEEDS_REVIEW` with `proposals_created > 0`.
   - `access_readiness.run.stopped`: `{agent_id, agent_display_name, run_id, state, reason_code, sponsor_principal_id}`, for runs that end `DENIED` or `FAILED` and for the two integrity alerts. (The run states are QUEUED, PREFLIGHT, RUNNING and the terminal DENIED, COMPLETED, NEEDS_REVIEW, FAILED, CANCELED; a cancelled run was the person's own choice and sends nothing.)
2. Routes in `EVENT_ROUTES`:
   - `run.stopped` to `ZID-EM-086`, audience `principal:sponsor_principal_id`. The existing wording ("blocked by policy") fits a policy stop; a failure uses the same template with the reason code in the body line.
   - `run.needs_review` to a NEW template `ZID-EM-161 "Access review proposals are waiting"` (class Security / approval, audience the sponsor). `ZID-EM-087` is not reused: it says an agent requested a protected action, which is not what a DAARA proposal is (a proposal asks a person to look, it requests no action).
3. Audience fallback: if the sponsor is not an active person (the same check as rule R-03), the route falls back to `role:OWNER`. A sponsor-less agent never produces silence.
4. Content rule: an email carries counts, the run id, the agent name and a link to the run page. It never carries a mandate id, a finding detail or a person's name. The detail stays behind sign-in.
5. Flood control: one email per run. A company that wants fewer can choose a daily digest (D-A1): the same events are collected by a worker step into one message at a fixed hour, keyed `digest:{tenant}:{date}`. The default is per run.
6. Mandatory versus optional: both are class Security (mandatory for the sponsor; no opt-out), which is how the existing security templates behave.

**Files touched.** `access_readiness/application/runs.py` (emit at the end of a run), `communication/application/dispatch.py` (two routes), `communication/templates/catalogue.json` (one new template), `contracts/asyncapi` (regenerated), the event catalogue, `ZID_EMAIL_ENABLED_TEMPLATES` for the stack.

**Acceptance.** (a) A run with two proposals emails the sponsor once, and the email contains no mandate or finding detail. (b) A run that ends `DENIED` emails the sponsor with the reason code. (c) A sponsor who has left falls back to the Owner. (d) A run with no proposals and no stop sends nothing. (e) The run, the email and the inbox alert carry the same correlation key, so one run is never three separate stories. (f) A failed send never changes the run's state (the existing rule for email).

**Open decisions.** D-A1: per run (default) or daily digest. D-A2: the fallback recipient when the sponsor is inactive (Owner by default).

---

## 2. Schedules

**Goal.** A company can ask the agent to review on a rhythm (daily, weekly or monthly) instead of by hand, under the same approval and the same limits as a manual run.

**What exists.** `mode` is `manual` only. The queue consumer worker step already drains runs that are queued, bounded and isolated per run. The setup's scope (purpose, resource kinds, max records, warning window, home region) is digested; an approval binds to that digest, and a change to any of it needs a new validation and approval.

**Design.**
1. A `schedule` becomes part of the setup scope: `{kind: "none" | "daily" | "weekly" | "monthly", at: "HH:MM" (UTC), weekday?: 0-6, day?: 1-28}`. Because it is inside the scope digest, turning a schedule on, off or changing it is a change an independent person approves, exactly like changing what the agent reads. A schedule can never be set without an approval.
2. State table `agent.access_review_schedule_state(setup_id, next_due, last_slot, last_run_id, paused_reason)`, tenant-scoped with row-level security.
3. A worker step `access_readiness_schedule_due`: for each approved setup with a schedule and `next_due <= now`, start ONE run with `mode = "scheduled"` and the idempotency key `sched:{setup_id}:{slot}`, so a retry or a second worker never starts the same slot twice. Then advance `next_due` to the next slot after now.
4. Catch-up: if the system was down across several slots, exactly one catch-up run is started, never one per missed slot. The run records `scheduled_for` and `started_at` so a late run is visible as late.
5. The initiator is a fixed system principal ("access-readiness-scheduler"), not a person. A scheduled run goes through the same preflight as a manual one: the approved digest still matches, the agent is ACTIVE, the sponsor is active, the policy and the runtime proof hold. If any fails the run is a recorded DENIED run, the slot is consumed, and the sponsor is emailed (item 1).
6. Stops: the schedule honours the existing pause (setup paused), the governance emergency stop, and a new automatic pause after three consecutive scheduled runs that ended DENIED or FAILED (reason `SCHEDULE_PAUSED_AFTER_FAILURES`). A person resumes it; a resumed schedule does not replay the missed slots.
7. Frequency floor: nothing more often than daily by default (D-B1). A tighter schedule is a policy decision, not a setting.
8. `MODE_NOT_ALLOWED` is replaced by: `scheduled` is refused unless the setup is approved with a schedule and the global `ZID_ACCESS_READINESS_SCHEDULES` switch is on (off by default, like the agent itself).

**Console.** The setup wizard gets one step, "How often", with the plain sentence it produces ("Every Monday at 07:00 UTC"), a note that changing it needs approval, and on the agent page the next run time and the last scheduled run.

**Acceptance.** (a) A schedule cannot be saved without going through validation and approval; the digest changes when the schedule changes. (b) Two workers racing on one slot start one run. (c) Down for three days with a daily schedule starts one run on recovery. (d) A scheduled run is refused when the agent is paused or stopped, and says why. (e) Three failures in a row pause the schedule and email the sponsor. (f) Resume does not replay.

**Open decisions.** D-B1: the allowed frequencies and the floor. D-B2: whether new agents default to no schedule (recommended).

---

## 3. Quotas and spend caps

**Goal.** A run, an agent and a company cannot use more than the owners allow, and the refusal is recorded, never silent.

**What exists.** `usage.py` asks a hook before the run and before each step (`run.start`, `evaluate_rules`, `explain_model_request`). Any answer other than exactly `ALLOW`, a timeout or an error is a denial recorded as `BUDGET_POLICY_DENY`. The shipped hook is `no_thresholds`, which permits. The setup caps `max_records`, with a hard ceiling of 500 (`MAX_RECORDS_LIMIT`). There is NO cap on the proposals of one run in this module today (only the retired `machine` path had one, 25, folding the rest into a single summary proposal), so a run over 500 records can create many proposals.

**An honest point about spend.** DAARA makes no paid call today: it reads its own database and applies rules. Its real cost is work, not money. So "spend cap" is designed as a cap on **cost units** that today are always zero, with the field and the denial path ready, so that when a paid step (the optional AI explanation, an outside provider read) is added the limit already exists. Pretending to cap money that is never spent would be theatre.

**Design.**
1. Limits, set per company (a baseline) and optionally tighter per agent:
   - `runs_per_day`, `runs_per_month`
   - `records_per_run` (already exists as `max_records`, hard ceiling 500; a company baseline can set it lower)
   - `proposals_per_run`: new. Findings beyond the cap are folded into ONE consolidated summary proposal rather than dropped, as the retired path did, so nothing is hidden and the queue is not flooded
   - `open_proposals`: a run is refused, with a clear reason, when the review queue is already full, so the queue cannot grow without bound
   - `cost_units_per_month` (zero-priced today)
2. A real hook `governed_usage_policy` replaces `no_thresholds`. It reads the limits and the counters and answers ALLOW or DENY with a reason code (`RUNS_PER_DAY_EXCEEDED`, `QUEUE_FULL`, `COST_CAP_REACHED`). It reuses the machine governance limits store and its UI (the Limits page already edits per-agent quotas), so there is one place to set them.
3. Counters in `agent.access_review_usage(tenant_id, agent_id, period, runs, records, proposals, cost_units)`, incremented in the same transaction as the step they count. A reservation is taken before the step and released if the step fails, so a crash never leaks capacity (the pattern the mandate ledger already uses).
4. A denial still ends the run as a recorded DENIED run with `BUDGET_POLICY_DENY` plus the specific reason, and the sponsor is told (item 1). No undocumented fallback.
5. The hook still fails closed: a timeout or an error denies.

**Acceptance.** (a) The Nth run of the day is denied, the N+1th recorded with the reason, and the next day allowed. (b) A full review queue denies a new run with `QUEUE_FULL`. (c) A crash mid-step does not consume the quota. (d) A company baseline cannot be exceeded by an agent setting. (e) With limits unset, behaviour is unchanged (the Q1 behaviour is the default).

**Open decisions.** D-C1: the numbers. Suggested starting points for an engineering default, to be replaced by the owners: 4 runs a day, 60 a month, 500 records a run (the existing ceiling), 25 proposals a run (the rest folded into one summary), 200 open proposals, cost units 0.

---

## 4. The separate, attested runner service

**Goal.** The thing that reads company metadata and applies the rules is not the same process as the cell that holds the database role and the keys. It proves what it is before it is trusted, and it can be stopped and replaced without touching the cell.

**What exists.** The run executes in the cell or worker process under a workload lease (`issue_workload_lease`) that is revoked when the run ends. A workload attestor exists (`zid_platform/attestor`, Docker and Kubernetes inspectors, levels up to 2) and the platform already verifies attestation statements signed by an attestor key (`/v1/machine/attestations:verify`). An API client agent can already authenticate with a signed assertion and a DPoP-bound token (`/v1/machine/api-agent-token`).

**Design.**
1. A new process, `zid-runner`, with no database credential. It talks to the cell only over the API.
2. The runner is an agent identity in the registry (blueprint `daara`, kind API client bound or workload bound), so it already has a sponsor, an operator and the activation gates. Nothing new is invented for identity.
3. Protocol, four calls, all authenticated with its own token:
   - `POST /v1/access-readiness/runner/claim`: the cell hands out ONE queued run whose preflight passed, with a lease id and a deadline. A run is claimed by at most one runner (a database claim with a version, so a second runner gets nothing).
   - `POST .../runs/{id}/read`: the two reads (item 5). The runner never queries a table.
   - `POST .../runs/{id}/heartbeat`: extends the lease; no heartbeat by the deadline and the cell takes the run back and marks the attempt lost.
   - `POST .../runs/{id}/result`: the rule outcome, the facts digest and the result digest, signed with the runner's key. The cell recomputes the facts digest from what it served and refuses a result that does not match, then writes the proposals itself. A runner can propose nothing the cell did not verify.
4. Attestation: before a claim is accepted the cell requires a valid, unexpired attestation of the runner's image at the configured level (D-D2; level 2 where a Docker or Kubernetes attestor exists, level 1 for a local run). A runner on an unattested image gets `RUNNER_NOT_ATTESTED`, and the run stays queued.
5. Rule version pinning: the runner reports the rule-set version and image digest it ran; the cell refuses a result from a version it does not hold (`RULE_SET_UNSUPPORTED`, which already exists).
6. The in-process path remains as the default for local development and for deployments that have not stood up a runner (`ZID_ACCESS_READINESS_RUNNER = inprocess | service`). Moving to `service` is a deployment switch, not a code fork.
7. Failure model: a lost runner leaves a run `CLAIMED` past its deadline; a worker step returns it to `QUEUED` once (attempt 2) and then marks it `FAILED` (reason `RUNNER_LOST`) with the sponsor emailed. No run is ever left silently half done.

**Acceptance.** (a) Two runners claiming at once: one wins, one gets nothing. (b) An unattested runner is refused. (c) A result with a wrong facts digest is refused and nothing is written. (d) A runner that stops heartbeating loses the run once, then the run fails visibly. (e) The runner process has no database URL and cannot connect to the database (checked in the deployment test). (f) The in-process mode still passes every existing test.

**Open decisions.** D-D1: where it runs (a second container in the same cell is the first step; a separate VM or cluster later). D-D2: the attestation level required per environment.

---

## 5. A gateway grant for every read

**Goal.** Each of the agent's two reads is an authorised, recorded, replay-proof tool call, not an in-process function call, so the read server can check for itself that this exact read was allowed for this exact run.

**What exists.** The tool gateway issues signed grants (audience is the tool server's own principal, tenant, arguments digest, short lifetime, single use) and a read server verifies them with `grant_problems`. Tool actions have signed receipts (CR-169). The agent's two read tools (`read_mandate_metadata`, `read_agent_identity_status`) are registered, ACTIVE, risk class 1, no side effect. Today `authorize(READ_*, resource)` runs in-process and writes a policy decision row per read.

**Design.**
1. With the runner (item 4) separate from the data, each read is a gateway call: the runner asks the gateway for a grant for tool `read_mandate_metadata` with a digest of its arguments (page size, cursor, status filter); the gateway evaluates policy (agent ACTIVE, mandate-free read allowed for this purpose, not frozen, quota ok from item 3), and returns a grant.
2. The read server (inside the cell, behind `/v1/access-readiness/runner/.../read`) verifies the grant: signature, audience, tenant, arguments digest equals the arguments actually sent, not expired, id not seen before. A grant for another run, page or tenant is refused.
3. The read returns only the approved metadata projection (ids, states, dates, scope sets). The result digest is recorded in the tool action receipt, so the evidence for a run lists, per read, the grant, the arguments digest, the result digest and the signed receipt.
4. The existing `access_review_policy_decision` rows stay as the human-readable ledger; the receipt is the cryptographic one. A mismatch between them is an integrity alert (the existing `EVIDENCE_INTEGRITY_ALERT`).
5. Pagination: one grant per page, so a run that reads 500 records in pages of 100 holds five grants, each bound to its page. A run cannot read more than the quota allows because the grant is refused first.
6. In `inprocess` mode the same checks run in the same process (the grant is issued and verified without the network), so one code path is exercised in both modes.

**Acceptance.** (a) A read without a grant is refused. (b) A grant used twice is refused the second time. (c) A grant for page 1 cannot fetch page 2. (d) A grant issued for run A is refused for run B. (e) Every read in a run has a receipt that verifies after key rotation. (f) A frozen agent's next read is refused at the gateway, not only at the next run.

---

## 6. Order of work and rough size

| Step | Work | Depends on | Size |
|---|---|---|---|
| 1 | Item 3: real usage hook, counters, limits page link | none | medium |
| 2 | Item 1: two events, new template `ZID-EM-161`, two routes, contract regeneration | none | small to medium |
| 3 | Item 2: schedule in the scope, due-run worker step, state table, wizard step | step 1 | medium |
| 4 | Item 4: runner service, claim and result calls, attestation check, in-process switch | steps 1 to 3 recommended | large |
| 5 | Item 5: per-read grants, receipts, page grants | step 4 | medium |

Each step ships behind its own switch (off by default), has its own migration, and keeps every existing test green.

## 7. Decisions needed from the owners

| Id | Question | Suggested default |
|---|---|---|
| D-A1 | Email per run, or one daily digest per company | Per run |
| D-A2 | Who is told when the sponsor is no longer active | The Owner |
| D-B1 | Allowed schedule frequencies and the floor | Daily, weekly, monthly; no more often than daily |
| D-B2 | Do new agents start with a schedule | No |
| D-C1 | The limits | 4 runs a day, 60 a month, 500 records a run, 25 proposals a run (rest folded into one summary), 200 open proposals |
| D-D1 | Where the runner runs first | A second container in the same cell |
| D-D2 | Attestation level required | Level 2 where an attestor exists, level 1 locally |

## 8. What this design does not do

- It adds no AI provider. The cost-unit cap exists so a paid step can be added later under a limit that is already there.
- It does not let the agent change a right, a grant, a role or a mandate. Every item here moves information or limits work; the one write the agent may make is still a row in the human review queue.
- It does not replace the independent approvals. A schedule, a limit baseline and a runner's attestation level are each decided by a person other than the one who asked.
- It does not make the agent "certified". The security owner's sign-off on the API-agent credential path, independent testing and a screen-reader pass remain separate instruments.
