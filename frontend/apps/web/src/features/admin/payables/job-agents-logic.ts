/** The agents a company has for one Bills & Payments job (approve bills, approve purchases, audit), and the name for one more. Pure. */

import type { AgentItem, Mandate } from "@zoiko/api-client";

import { blueprintIdFor, planToQuery } from "../agents/create-agent-logic";
import { mandatesFor } from "../agents/tool-run-logic";

export type JobAgentState = "in_use" | "ready" | "needs_mandate" | "unfinished";

export type JobAgent = { id: string; name: string; state: JobAgentState; finishHref: string };

const GONE = new Set(["REVOKED", "RETIRED"]);

/** Every agent of the company that holds the tool and is not retired; the one Settings uses comes first. `mandates: null` means the job needs none. */
export function jobAgents(agents: AgentItem[], tool: string, inUse: string | null, mandates: Mandate[] | null): JobAgent[] {
  return agents
    .filter((a) => !GONE.has(a.status) && !a.parent_agent_id && a.allowed_tools.includes(tool))
    .map((a) => {
      const id = a.agent_principal_id;
      const state: JobAgentState =
        a.status !== "ACTIVE" ? "unfinished" : id === inUse ? "in_use" : mandates && mandatesFor(mandates, id, tool).length === 0 ? "needs_mandate" : "ready";
      // only an agent made by the guided page can be finished there
      const guided = blueprintIdFor(a.agent_name) === a.blueprint_id;
      return { id, name: a.agent_name, state, finishHref: guided ? `/admin/agents/new${planToQuery({ name: a.agent_name, tools: a.allowed_tools })}` : "/admin/agents" };
    })
    .sort((a, b) => Number(b.id === inUse) - Number(a.id === inUse) || a.name.localeCompare(b.name));
}

/** The guided create page, filled in with a name no agent has used yet: "Purchase approval agent", then "… 2", "… 3". */
export function addAgentHref(agents: AgentItem[], base: string, tool: string): string {
  const taken = (name: string) => agents.some((a) => a.agent_name.toLowerCase() === name.toLowerCase() || a.blueprint_id === blueprintIdFor(name));
  let name = base;
  for (let n = 2; taken(name); n += 1) name = `${base} ${n}`;
  return `/admin/agents/new${planToQuery({ name, tools: [tool] })}`;
}
