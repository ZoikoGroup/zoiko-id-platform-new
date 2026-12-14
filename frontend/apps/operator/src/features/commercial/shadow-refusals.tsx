"use client";

import { Button, Card, DataTable, EmptyState } from "@zoiko/ui";
import { ShieldAlert } from "lucide-react";

import { ApiErrorView, useCellQuery } from "@/lib/op";

import { COMMERCIAL_KEY } from "./keys";
import { refusalsCsv, type Refusal } from "./shadow-refusals-logic";

/** Who would be refused if plan limits were enforced. Read it before setting a company, or the deployment, to ENFORCE. */
export function ShadowRefusalsView() {
  const list = useCellQuery([...COMMERCIAL_KEY, "shadow-refusals"], (api) => api.commercial.shadowRefusals());
  const download = (items: Refusal[]) => {
    const url = URL.createObjectURL(new Blob([refusalsCsv(items)], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "shadow-refusals.csv";
    a.click();
    URL.revokeObjectURL(url);
  };
  return (
    <Card title="Would be refused" description="Recorded while plan limits only report. Each company should buy the plan or get an override before it is set to enforce.">
      {list.isPending ? (
        <p className="text-sm text-ink-muted">Loading…</p>
      ) : list.error ? (
        <ApiErrorView error={list.error} title="The list could not be loaded" onRetry={() => void list.refetch()} />
      ) : (
        <div className="space-y-3">
          {list.data.items.length ? (
            <Button size="sm" variant="secondary" onPress={() => download(list.data.items)}>
              Download CSV
            </Button>
          ) : null}
          <DataTable
            caption="Uses the plan would have refused"
            rows={list.data.items}
            rowKey={(r: Refusal) => `${r.tenant_id} ${r.kind} ${r.item}`}
            columns={[
              { key: "tenant", header: "Company", render: (r: Refusal) => <span className="font-mono text-xs">{r.tenant_id}</span> },
              { key: "item", header: "What", render: (r: Refusal) => <span className="font-mono text-xs">{r.item}</span> },
              { key: "plan", header: "Plan", render: (r: Refusal) => r.plan_code },
              { key: "last", header: "Last seen (UTC)", render: (r: Refusal) => r.last_seen.replace("T", " ").slice(0, 16) },
              { key: "times", header: "Times", render: (r: Refusal) => r.times },
            ]}
            empty={<EmptyState icon={ShieldAlert} title="Nothing recorded">No company has used something its plan does not include.</EmptyState>}
          />
        </div>
      )}
    </Card>
  );
}
