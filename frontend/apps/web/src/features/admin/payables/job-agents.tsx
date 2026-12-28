"use client";

import type { AgentItem, Mandate } from "@zoiko/api-client";
import { Badge, Button, ButtonLink } from "@zoiko/ui";
import { Plus } from "lucide-react";

import { addAgentHref, jobAgents, type JobAgentState } from "./job-agents-logic";

const STATE: Record<JobAgentState, { badge: string; tone: "ok" | "neutral" | "warn"; next: string }> = {
  in_use: { badge: "In use", tone: "ok", next: "This agent does the work now." },
  ready: { badge: "Ready", tone: "neutral", next: "Press Use this agent to hand the work to it." },
  needs_mandate: { badge: "Needs a mandate", tone: "warn", next: "Give it a mandate (its spending permission) first." },
  unfinished: { badge: "Not switched on", tone: "warn", next: "Finish setting it up first." },
};

/** The agents for one job, one row each with its next step, and a button for one more. */
export function JobAgents({ agents, tool, baseName, inUse, mandates, busy, onUse }: {
  agents: AgentItem[];
  tool: string;
  baseName: string;
  inUse: string | null;
  mandates: Mandate[] | null;
  busy: boolean;
  onUse: (agentId: string) => void;
}) {
  const rows = jobAgents(agents, tool, inUse, mandates);
  return (
    <div className="mb-4 space-y-2">
      {rows.length ? (
        <ul className="divide-y divide-line rounded-md border border-line">
          {rows.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
              <div>
                <p className="flex items-center gap-2 text-sm font-medium">
                  {r.name}
                  <Badge tone={STATE[r.state].tone}>{STATE[r.state].badge}</Badge>
                </p>
                <p className="text-sm text-ink-muted">{STATE[r.state].next}</p>
              </div>
              {r.state === "ready" ? (
                <Button size="sm" variant="secondary" isDisabled={busy} aria-label={`Use ${r.name}`} onPress={() => onUse(r.id)}>
                  Use this agent
                </Button>
              ) : r.state === "needs_mandate" ? (
                <ButtonLink size="sm" variant="secondary" href="/admin/agents?tab=mandates">
                  Give a mandate
                </ButtonLink>
              ) : r.state === "unfinished" ? (
                <ButtonLink size="sm" variant="secondary" href={r.finishHref}>
                  Finish setting up
                </ButtonLink>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      <ButtonLink size="sm" variant="secondary" icon={<Plus aria-hidden className="size-4" />} href={addAgentHref(agents, baseName, tool)}>
        {rows.length ? "Add another agent" : "Add an agent"}
      </ButtonLink>
    </div>
  );
}
