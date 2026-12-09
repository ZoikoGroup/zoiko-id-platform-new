/**
 * What a mandate may hand an AI agent: exactly what the agent's own tools do.
 *
 * A mandate that names actions an agent's tools cannot perform gives the agent authority it can never use, and Access readiness raises it as
 * AUTHORITY_BEYOND_EXECUTOR (HIGH). So when the executor is an agent, the dialog offers only the actions of its tools (each tool has one
 * canonical action), fills them and the tool list in, and refuses anything else before it is sent.
 *
 * Pure: no network.
 */

import type { AgentItem, ToolItem } from "@zoiko/api-client";

import { resourceFor } from "./tool-coverage";

export type ExecutorScope = {
  agentName: string;
  /** The canonical action of each of the agent's tools, once each, in tool order. */
  actions: string[];
  /** The agent's tools, as the mandate's tool list. */
  tools: string[];
  /** The resource each action works on (`mandate:*`, `agent:*`, `invoice:*` ...), once each: what the mandate's resource scope must cover. */
  resources: string[];
  /** Which tool each action comes from, for the label. */
  toolFor: Record<string, string>;
  /** Every tool only reads: a money limit means nothing for it. */
  readOnly: boolean;
  /** Tools the agent lists that are not registered (or retired): they give no action. */
  unknownTools: string[];
};

/** The scope of the agent with this principal id, or null when the executor is not one of the company's agents. */
export function executorScope(executorId: string, agents: AgentItem[], tools: ToolItem[]): ExecutorScope | null {
  const agent = agents.find((a) => a.agent_principal_id === executorId);
  if (!agent) return null;
  const actions: string[] = [];
  const toolFor: Record<string, string> = {};
  const unknownTools: string[] = [];
  let readOnly = true;
  for (const id of agent.allowed_tools) {
    const t = tools.find((x) => x.tool_id === id && x.status !== "RETIRED");
    if (!t) {
      unknownTools.push(id);
      continue;
    }
    if (t.side_effect !== "NONE") readOnly = false;
    if (!actions.includes(t.canonical_action)) {
      actions.push(t.canonical_action);
      toolFor[t.canonical_action] = t.tool_id;
    }
  }
  const resources = [...new Set(actions.map(resourceFor))];
  return { agentName: agent.agent_name, actions, tools: agent.allowed_tools.filter((t) => !unknownTools.includes(t)), resources, toolFor, readOnly, unknownTools };
}

/** The dialog's starting values for a mandate to this agent, limited to one tool when given and to what the grant allows. */
export function prefillFor(scope: ExecutorScope, toolId?: string, grantActions?: string[] | null): { actions: string; tools: string; resources: string } {
  const actions = scope.actions.filter((a) => (!toolId || scope.toolFor[a] === toolId) && grantAllows(grantActions, a));
  const tools = toolId ? scope.tools.filter((t) => t === toolId) : scope.tools;
  return { actions: actions.join("\n"), tools: tools.join("\n"), resources: [...new Set(actions.map(resourceFor))].join("\n") };
}

/** The actions in `chosen` that the agent's tools cannot perform (what would raise AUTHORITY_BEYOND_EXECUTOR). */
export function beyondAgent(chosen: string[], scope: ExecutorScope): string[] {
  return chosen.filter((a) => !scope.actions.includes(a));
}

/** A grant's action list allows this action (null means any action). */
export function grantAllows(grantActions: string[] | null | undefined, action: string): boolean {
  return grantActions == null || grantActions.includes(action);
}
