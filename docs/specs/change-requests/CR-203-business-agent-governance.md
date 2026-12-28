# CR-203 — Business includes agent governance; run starts lock per company

27 December 2026, owner instruction: every agent a plan includes can use its tools.

- **Business includes agent governance**, spending budgets included (commercial_0055 and the capability
  bands). Before, a Business agent could make no tool call that costs money. Scale no longer differs from
  Business in agent features, only in numbers. This replaces the Scale-only statement of CR-198 and the
  "budgets stay with Scale" line of CR-201.
- **Run starts are serialised per company**, not across all companies.
- Tested: 25 agents of one Scale company starting at once are all admitted, the 26th waits, and each running
  agent's tool call passes. This is a concurrency check on one local database. No capacity or latency test of
  a deployment has been run.
