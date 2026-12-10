# CR-191: Bills & Payments automatic steps, the agent's daily summary, bills in the Approvals inbox

Status: built 10 Dec 2026 (uncommitted). Design: [payables-agent-design.md](../payables-agent-design.md). Extends [CR-190](CR-190-payables-bills-purchases-payments.md).

Source: owner instruction ("complete the agent gaps"). The gaps were: a company was never told when its agent approved a bill; bills waiting for a
person were only on the Bills page; the bill agent ran only when someone pressed *Run bill agent*; and every upload waited for a person to confirm
what the reader found, even when it read everything.

## Change

- **Migration `machine_0023`** adds three columns to `agent.payables_policy`: `auto_run_on_ready` and `add_read_bills` (both `false` by default)
  and `agent_summary_through` (the end of the last summarised period). Additive only; no data changes.
- **Run the bill agent as soon as a bill is ready** (`auto_run_on_ready`, needs a bill agent). When a person adds or corrects a bill and it is
  PENDING, the same request starts the bill agent on that bill with that person's own decision for `invoice.approve` on the agent, exactly as
  *Run bill agent* does (the loop is now one function, `bill_agent_runs`, used by both). The agent is still never started without a person and
  never by a worker. If that person may not start the agent (no grant, a stale sign-in) or anything else stops the run, the bill is untouched and
  waits; the answer carries `agent_run: {ran: false, reason}`. Saving the policy without a bill agent turns the switch off.
- **Add an uploaded bill at once when it was read clearly** (`add_read_bills`). An upload becomes a bill in the same request only when the reader
  found the supplier name, the reference, the amount and the currency, the supplier is already in the register, and the file is not a duplicate.
  The person who uploaded it is the one who added it (so they cannot approve it). Anything less, or any check that refuses it, leaves the upload
  as a suggestion for a person to finish, as before. The bill then follows the automatic run above if that is on.
- **Daily summary of the agent's work.** A worker step (`payables_summary`) raises `payables.agent.daily_summary` once a day per company whose
  agents approved or sent bills to people in the period: counts and per-currency totals only (never added across currencies), no supplier,
  bill reference or person. New email **ZID-EM-166** "What your bill agent did in the last day" to the BILLING contact, Owner fallback, class
  Security / approval. Estate 166 templates. A quiet day sends nothing; the period still moves on. A period is summarised at most once.
- **Approvals inbox.** Workspace > Approvals shows "Bills waiting for approval" (up to five, with a link to Bills & Payments) to anyone who may
  read payables. Approving still happens on the bill.
- **Console.** Bills & Payments > Settings has an "Automatic steps" card with the two switches; adding or uploading a bill says what the agent did.

## Rules kept

An agent never adds a bill, changes bank details or releases a payment. Whoever added a bill does not approve it. An agent's approval needs a
mandate that holds the amount. Nothing here moves money.

## Not changed / still open

- Owner decisions D-1..D-6 (bands, hold, duplicate window, tolerance, accounting connector) keep their defaults.
- A bill email inbox (suppliers emailing bills in) needs an inbound mail provider choice: not built.
- The agent cannot hold or flag a bill by itself; it approves or sends to people (by design: a hold is a person's decision).

## Tests

`test_tool_runs_pg.py` (automatic run approves a small bill and sends a large one to people; read uploads are refused unless complete and known;
the summary is raised once with counts and totals), `test_email_pg.py` (ZID-EM-166 routed and rendered), `test_payables_domain.py` (switches and
totals), `test_email_estate.py` (166 templates, snapshot), web `payables-logic.test.ts` (messages).
