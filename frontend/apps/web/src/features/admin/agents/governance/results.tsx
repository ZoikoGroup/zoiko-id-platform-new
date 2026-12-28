"use client";

import { Badge, Card, DataTable, EmptyState } from "@zoiko/ui";
import { ListChecks } from "lucide-react";
import Link from "next/link";

import { QueryView, useCellQuery } from "@/lib/cell";

import { govKey } from "./logic";
import { runResult } from "./results-logic";

/** What the agents actually did and how each run ended. Read from the run record, so it shows in shadow mode too. */
export function AgentResults({ agentId }: { agentId?: string }) {
  const runs = useCellQuery(govKey("results", "all"), (a) => a.agents.toolRuns(), { refetchInterval: 30000 });
  const agents = useCellQuery(["agents", "list", ""], (a) => a.agents.list(undefined), { enabled: !agentId });
  const name = (id: string) => agents.data?.items.find((a) => a.agent_principal_id === id)?.agent_name ?? id.slice(0, 8);
  return (
    <Card padded={false} title="Agent results" description="What an agent did and how it ended, newest first. The last 50 runs across the company.">
      <QueryView query={runs}>
        {(data) => (
          <DataTable
            caption="Agent results"
            dense
            rows={data.runs.filter((r) => !agentId || r.agent_id === agentId)}
            rowKey={(r) => r.run_id}
            empty={<EmptyState icon={ListChecks} title="No runs yet">A run appears here as soon as an agent does something.</EmptyState>}
            columns={[
              { key: "at", header: "When (UTC)", render: (r) => <span className="tabular text-xs">{r.created_at.replace("T", " ").slice(0, 19)}</span> },
              ...(agentId ? [] : [{ key: "agent", header: "Agent", render: (r: (typeof data.runs)[number]) => name(r.agent_id) }]),
              { key: "task", header: "Task", render: (r) => runResult(r).task },
              {
                key: "result",
                header: "Result",
                render: (r) => {
                  const x = runResult(r);
                  return <Badge size="xs" tone={x.tone}>{x.words}</Badge>;
                },
              },
              {
                key: "open",
                header: "",
                render: (r) => {
                  const href = runResult(r).href;
                  return href ? <Link className="text-xs font-medium text-brand-700 underline" href={href}>Open Bills &amp; Payments</Link> : null;
                },
              },
            ]}
          />
        )}
      </QueryView>
    </Card>
  );
}
