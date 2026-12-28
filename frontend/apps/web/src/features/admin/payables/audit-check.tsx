"use client";

import type { Payables as AP } from "@zoiko/api-client";
import { Banner, Button } from "@zoiko/ui";
import { ShieldCheck } from "lucide-react";

import { ApiErrorView, useCellMutation, useCellQuery } from "@/lib/cell";

import { auditVerdict } from "./payables-logic";
import { ALL, KEYS } from "./shared";

/** The audit agent's last verdict on an approved bill or purchase, and "Check this" to run it again. */
export function AuditCheck({ kind, id, history }: { kind: "bills" | "orders"; id: string; history: AP.HistoryEvent[] }) {
  const policy = useCellQuery(KEYS.policy, (a) => a.payables.policy());
  const run = useCellMutation<void, AP.AuditVerdict>((a) => a.payables.audit(kind, id), {
    invalidate: ALL,
    success: (r) => (!r.ran ? "The audit agent could not check it" : r.passed ? "Passed the audit check" : "Needs a look"),
  });
  const last = auditVerdict(history);
  return (
    <section className="space-y-2" aria-label="Audit check">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">Audit check</h3>
        {policy.data?.audit_run ? (
          <Button size="sm" variant="secondary" pending={run.isPending} icon={<ShieldCheck aria-hidden className="size-4" />} onPress={() => run.mutate()}>
            Check this
          </Button>
        ) : null}
      </div>
      {last ? (
        <Banner tone={last.passed ? "ok" : "warn"} title={last.passed ? "Passed" : "Needs a look"}>
          {last.text}
        </Banner>
      ) : (
        <p className="text-sm text-ink-muted">{policy.data?.audit_run ? "Not checked yet." : "Choose an audit agent in Settings to check approved items."}</p>
      )}
      {run.data && !run.data.ran ? <p className="text-xs text-danger-fg">The agent did not run: {(run.data.reason ?? "").toLowerCase().replace(/_/g, " ")}.</p> : null}
      {run.error ? <ApiErrorView error={run.error} /> : null}
    </section>
  );
}
