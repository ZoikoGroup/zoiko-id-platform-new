import type { ToolRun } from "@zoiko/api-client";

const TASK: Record<string, string> = {
  "invoices.approve": "Check a bill",
  "purchases.approve": "Check a purchase",
  "purchases.create": "Ask for a purchase",
  "payments.prepare": "Prepare a payment batch",
  "evidence.lookup": "Read the audit trail",
};

export type RunResult = { task: string; words: string; tone: "ok" | "warn" | "danger"; href: string | null };

/** How one agent run ended, in plain words. "FAILED" with SENT_TO_PEOPLE is not an error: the agent left the decision to a person. */
export function runResult(run: Pick<ToolRun, "tool_id" | "outcome" | "result">): RunResult {
  const task = TASK[run.tool_id] ?? run.tool_id;
  const href = run.tool_id.startsWith("invoices.") || run.tool_id.startsWith("purchases.") || run.tool_id.startsWith("payments.") ? "/admin/payables" : null;
  if (run.result === "SENT_TO_PEOPLE") return { task, words: "Left for a person to decide", tone: "warn", href };
  if (run.outcome === "FAILED") return { task, words: `Not done: ${(run.result ?? "unknown reason").toLowerCase().replace(/_/g, " ")}`, tone: "danger", href };
  const done: Record<string, string> = {
    "invoices.approve": "Bill approved",
    "purchases.approve": "Purchase approved",
    "purchases.create": "Purchase request recorded",
    "payments.prepare": "Payment batch prepared",
  };
  return { task, words: done[run.tool_id] ?? "Done", tone: "ok", href };
}
