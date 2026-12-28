"use client";

import type { AgentUsageRow } from "@zoiko/api-client";
import { Badge, Card, EmptyState, Meter } from "@zoiko/ui";
import { Bot } from "lucide-react";

import { QueryView, useCellQuery } from "@/lib/cell";

import { BILLING_KEY, count, money, usageTone } from "./shared";

/** Agent by agent: the month's runs (each is one machine grant) and how much of every approved money limit is used up. */
export function AgentUsage({ month }: { month: string }) {
  const usage = useCellQuery([...BILLING_KEY, "agent-usage", month], (api) => api.agents.usage(month));
  return (
    <QueryView query={usage}>
      {(u) => {
        const active = u.agents.filter((a) => a.status === "ACTIVE").length;
        const runs = u.agents.reduce((n, a) => n + a.runs, 0);
        return (
          <Card
            title="Your agents"
            description={`${count(active)} active of ${count(u.agents.length)} · ${count(runs)} ${runs === 1 ? "run" : "runs"} in ${u.month}. Each run counts as one machine grant. A limit is used up as the agent approves; it is the mandate's limit, not a monthly one.`}
          >
            {u.agents.length === 0 ? (
              <EmptyState title="No agents yet" icon={Bot}>Agents you create appear here.</EmptyState>
            ) : (
              <ul className="divide-y divide-line">
                {u.agents.map((a) => (
                  <AgentRow key={a.agent_id} a={a} />
                ))}
              </ul>
            )}
          </Card>
        );
      }}
    </QueryView>
  );
}

function AgentRow({ a }: { a: AgentUsageRow }) {
  return (
    <li className="space-y-2 py-3 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <span className="flex items-center gap-2 font-medium">
          {a.name}
          <Badge tone={a.status === "ACTIVE" ? "ok" : "neutral"} size="xs">{a.status.toLowerCase().replace(/_/g, " ")}</Badge>
        </span>
        <span className="tabular font-semibold">
          {count(a.runs)} <span className="text-xs font-normal text-ink-subtle">{a.runs === 1 ? "run" : "runs"}</span>
        </span>
      </div>
      {a.limits.length === 0 ? <p className="text-xs text-ink-subtle">No active mandate, so no limit to use.</p> : null}
      {a.limits.map((l, i) => {
        if (l.limit === null || l.currency === null) return <p key={i} className="text-xs text-ink-subtle">A mandate with no money limit.</p>;
        const pct = Number(l.limit) > 0 ? (Number(l.used) / Number(l.limit)) * 100 : 100;
        return (
          <div key={i}>
            <Meter
              label={`Limit until ${new Date(l.valid_to).toLocaleDateString()}`}
              value={Number(l.used)}
              max={Math.max(Number(l.limit), 1)}
              tone={usageTone(pct)}
              valueText={`${money(l.used, l.currency)} of ${money(l.limit, l.currency)} (${Math.round(pct)}%)`}
            />
            {pct >= 100 ? <p className="mt-1 text-xs text-warn-fg">Used up: give this agent a new mandate, or its work goes to people.</p> : null}
          </div>
        );
      })}
    </li>
  );
}
