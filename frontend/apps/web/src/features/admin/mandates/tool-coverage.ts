/**
 * For every agent and every tool it holds: can it use the tool, and does it need a mandate to? Worked out from the same rules the platform
 * applies when the agent calls the tool (the tool gateway and the policy decision), so the Mandates page says in advance what a call would
 * meet, instead of the person finding out from a refusal.
 *
 *  - An agent that signs in with a key proves only its key: basic assurance, enough for risk 1 and nothing above (ASSURANCE_INSUFFICIENT).
 *  - A tool that is irreversible, moves money outside, or is marked as needing one, always needs a mandate (MANDATE_REQUIRED).
 *  - Any tool used on behalf of someone else (a person or the company) needs a mandate covering its action, resource and tool
 *    (MANDATE_MISSING, MANDATE_SCOPE_EXCEEDED, MANDATE_TOOL_NOT_ALLOWED).
 *  - A risk 1 tool used on the agent's own account needs neither.
 *
 * Pure: no network, no clock.
 */

import type { AgentItem, BlueprintRelease, BuildItem, Mandate, ToolItem } from "@zoiko/api-client";

import { platformRuns } from "../agents/create-agent-logic";

/** The resource each known action works on, as the tool names it in a call. Anything else: the action's first part, e.g. `report.read` -> `report:*`. */
const RESOURCE_OF: Record<string, string> = {
  "mandate.metadata.read": "mandate:*",
  "workload_identity.status.read": "agent:*",
  "invoice.approve": "invoice:*",
  "purchase.create": "purchase:*",
  "purchase.approve": "purchase:*",
  "payment.release": "payment:*",
  "evidence.read": "evidence:*",
};

export function resourceFor(action: string): string {
  return RESOURCE_OF[action] ?? `${action.split(".")[0] || action}:*`;
}

/** The highest risk class a key-signed agent can act at. */
export const KEY_AGENT_MAX_RISK = 1;

export type AgentKind = "api" | "image" | "unknown";

/** How the agent runs, from the software its release names: an API client build signs in with a key; any other build is a container image. */
export function agentKind(agent: AgentItem, builds: BuildItem[], releases: BlueprintRelease[]): AgentKind {
  const release = releases.find((r) => r.blueprint_id === agent.blueprint_id && r.version === agent.blueprint_version);
  if (!release) return "unknown";
  const build = builds.find((b) => b.artifact_digest === release.artifact_digest);
  if (!build) return "unknown";
  return build.kind === "API_CLIENT" ? "api" : "image";
}

/** A tool that is never run on the agent's own account. */
export function needsMandate(t: ToolItem): boolean {
  return t.requires_mandate || t.side_effect === "IRREVERSIBLE" || t.side_effect === "EXTERNAL_TRANSACTION";
}

/** The active mandates that let this agent use this tool: it is their executor, they name the tool's action, and they allow the tool. */
export function coveringMandates(agentId: string, t: ToolItem, mandates: Mandate[]): Mandate[] {
  return mandates.filter(
    (m) => m.status === "ACTIVE" && m.executor_principal_id === agentId && m.allowed_actions.includes(t.canonical_action) && (m.tools.length === 0 || m.tools.includes(t.tool_id)),
  );
}

export type CoverageState = "ready" | "needs_mandate" | "cannot_run" | "tool_off";

export type Coverage = {
  state: CoverageState;
  /** One plain sentence: what a call meets today. */
  text: string;
  /** The active mandates covering it, if any. */
  mandates: Mandate[];
  /** Whether creating a mandate is the next useful step. */
  offerMandate: boolean;
};

export function coverage(agent: AgentItem, t: ToolItem | undefined, kind: AgentKind, mandates: Mandate[]): Coverage {
  if (!t || t.status !== "ACTIVE") {
    return { state: "tool_off", text: "This tool is not switched on, so no call can use it. Activate it on the Tools tab.", mandates: [], offerMandate: false };
  }
  const covering = coveringMandates(agent.agent_principal_id, t, mandates);
  if (platformRuns(t) && t.default_risk_class > KEY_AGENT_MAX_RISK) {
    // Run inside the platform like the access readiness agent: a person starts it from Agents > Run a tool and their sign-in covers the risk.
    const how = `Risk ${t.default_risk_class}: a person starts it from Agents > Run a tool, and their sign-in covers the risk.`;
    if (needsMandate(t)) {
      return covering.length
        ? { state: "ready", text: `Ready. ${how} Mandate ${covering[0]!.mandate_id.slice(0, 8)} covers it (this tool always needs one).`, mandates: covering, offerMandate: false }
        : { state: "needs_mandate", text: `${how} It always needs a mandate, and no active mandate covers it yet.`, mandates: [], offerMandate: true };
    }
    return { state: "ready", text: `Ready. ${how} The person needs authority over ${t.canonical_action}.`, mandates: covering, offerMandate: !covering.length };
  }
  if (kind === "api" && t.default_risk_class > KEY_AGENT_MAX_RISK) {
    return {
      state: "cannot_run",
      text: `Risk ${t.default_risk_class}: an agent that signs in with a key clears risk 1 only, so every call is refused. Register the tool at risk 1.`,
      mandates: covering,
      offerMandate: false,
    };
  }
  if (needsMandate(t)) {
    return covering.length
      ? { state: "ready", text: `Ready: mandate ${covering[0]!.mandate_id.slice(0, 8)} covers it (this tool always needs one).`, mandates: covering, offerMandate: false }
      : { state: "needs_mandate", text: "This tool always needs a mandate, and no active mandate covers it yet.", mandates: [], offerMandate: true };
  }
  if (covering.length) {
    return { state: "ready", text: `Ready on its own account, and mandate ${covering[0]!.mandate_id.slice(0, 8)} lets it act for someone too.`, mandates: covering, offerMandate: false };
  }
  return t.default_risk_class <= 1
    ? { state: "ready", text: "Ready on its own account. A mandate is only needed if it acts for a person or the company.", mandates: [], offerMandate: true }
    : {
        state: "ready",
        text: `Risk ${t.default_risk_class}: works on its own account only with authority over ${t.canonical_action} (given under Authority). A mandate is needed if it acts for someone.`,
        mandates: [],
        offerMandate: true,
      };
}

export type ToolRow = { agent: AgentItem; kind: AgentKind; toolId: string; tool: ToolItem | undefined; coverage: Coverage };

/** One row per live agent and tool it holds, agents in the order given. */
export function toolRows(agents: AgentItem[], tools: ToolItem[], builds: BuildItem[], releases: BlueprintRelease[], mandates: Mandate[]): ToolRow[] {
  const rows: ToolRow[] = [];
  for (const agent of agents) {
    if (agent.status === "REVOKED" || agent.status === "RETIRED") continue;
    const kind = agentKind(agent, builds, releases);
    for (const toolId of agent.allowed_tools) {
      const tool = tools.find((x) => x.tool_id === toolId);
      rows.push({ agent, kind, toolId, tool, coverage: coverage(agent, tool, kind, mandates) });
    }
  }
  return rows;
}

/** What is wrong with a mandate for the agent it is given to; empty when nothing is. Shown beside it in the registry. */
export function mandateProblems(m: Mandate, agents: AgentItem[], tools: ToolItem[], builds: BuildItem[], releases: BlueprintRelease[]): string[] {
  const agent = agents.find((a) => a.agent_principal_id === m.executor_principal_id);
  if (!agent) return [];
  const out: string[] = [];
  const held = agent.allowed_tools.map((id) => tools.find((t) => t.tool_id === id)).filter((t): t is ToolItem => Boolean(t));
  const doable = new Set(held.map((t) => t.canonical_action));
  const beyond = m.allowed_actions.filter((a) => !doable.has(a));
  if (beyond.length) out.push(`${agent.agent_name} has no tool for ${beyond.join(", ")}`);
  const notHeld = m.tools.filter((t) => !agent.allowed_tools.includes(t));
  if (notHeld.length) out.push(`${agent.agent_name} does not hold ${notHeld.join(", ")}`);
  if (agentKind(agent, builds, releases) === "api") {
    const tooRisky = held.filter((t) => m.allowed_actions.includes(t.canonical_action) && t.default_risk_class > KEY_AGENT_MAX_RISK && !platformRuns(t));
    if (tooRisky.length) out.push(`signs in with a key, so it cannot use ${tooRisky.map((t) => `${t.tool_id} (risk ${t.default_risk_class})`).join(", ")}`);
  }
  if (agent.status !== "ACTIVE") out.push(`${agent.agent_name} is ${agent.status.toLowerCase().replace(/_/g, " ")}`);
  return out;
}
