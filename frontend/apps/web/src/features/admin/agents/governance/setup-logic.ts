/** Pure helpers for the guided governance page: what is left to do for one agent, and the exact bodies it sends. */
import type { GovBaseline, GovLease, GovLeaseInput, GovPolicy } from "@zoiko/api-client";

// what each tool the platform runs itself is asked with at the gateway, so nobody has to know it
export const KNOWN_REQUESTS: Record<string, { kind: string; purpose: string; label: string }> = {
  "invoices.approve": { kind: "invoice", purpose: "bill-agent", label: "Approve bills within its limit" },
  "purchases.approve": { kind: "purchase", purpose: "purchase-agent", label: "Approve purchases within its limit" },
  "evidence.lookup": { kind: "evidence", purpose: "audit-agent", label: "Read audit trails to check approvals" },
  read_mandate_metadata: { kind: "mandate", purpose: "access_posture_review", label: "Read mandate details" },
  read_agent_identity_status: { kind: "agent", purpose: "access_posture_review", label: "Read agent identity status" },
};

export const MAX_DAYS = 90;

/** The agent's tools this page can set up, and those that need the full Permissions page. */
export function splitTools(agentTools: string[]): { known: string[]; other: string[] } {
  return { known: agentTools.filter((t) => t in KNOWN_REQUESTS), other: agentTools.filter((t) => !(t in KNOWN_REQUESTS)) };
}

export function rulesAllow(baseline: GovBaseline | null | undefined, tools: string[], region: string): boolean {
  return !!baseline && tools.every((t) => baseline.allowed_tools.includes(t)) && baseline.allowed_regions.includes(region);
}

export function liveTools(policy: GovPolicy | null | undefined, effective: GovLease[]): string[] {
  return policy ? [...new Set(effective.filter((g) => g.state === "EFFECTIVE").map((g) => g.tool_id))] : [];
}

export function setupProblem(tools: string[], region: string, days: string): string | null {
  if (!tools.length) return "Tick at least one thing the agent may do.";
  if (!region.trim() || /[*?%]/.test(region)) return "Name the region exactly, for example uk-1.";
  const n = Number(days);
  if (!Number.isInteger(n) || n < 1 || n > MAX_DAYS) return `Give between 1 and ${MAX_DAYS} days.`;
  return null;
}

/**
 * The leases of the new version. A ticked tool keeps the exact resource and purpose it already has, else gets the platform's own.
 * An unticked one is left out. Permissions for tools this page does not manage are carried over unchanged.
 */
export function buildLeases(current: GovPolicy | null | undefined, picked: string[], region: string, days: number, now = Date.now()): GovLeaseInput[] {
  const until = new Date(now + days * 86400000).toISOString();
  const grants = current?.grants ?? [];
  const carried: GovLeaseInput[] = grants
    .filter((g) => !(g.tool_id in KNOWN_REQUESTS) && Date.parse(g.valid_until) > now)
    .map((g) => ({ tool_id: g.tool_id, resource_kind: g.resource_kind, resource_selector: g.resource_selector, purpose: g.purpose, region: g.region, valid_until: g.valid_until }));
  const mine = picked.flatMap((tool) => {
    const existing = grants.filter((g) => g.tool_id === tool);
    const known = KNOWN_REQUESTS[tool]!;
    const shapes = existing.length ? existing : [{ resource_kind: known.kind, resource_selector: `${known.kind}:`, purpose: known.purpose }];
    return shapes.map((s) => ({ tool_id: tool, resource_kind: s.resource_kind, resource_selector: s.resource_selector, purpose: s.purpose, region, valid_until: until }));
  });
  return [...carried, ...mine];
}

/** How a person closes each alert. Alerts are computed from live state, so they disappear when the cause is gone. */
export const HOW_TO_CLOSE: Record<string, { text: string; fix?: "setup" | "approvals" | "monitoring" }> = {
  INCIDENT_OPEN: { text: "Lift the emergency stop when it is safe to.", fix: "monitoring" },
  SPONSOR_INVALID: { text: "Give the agent an active sponsor, or retire it.", fix: "monitoring" },
  POLICY_DRIFT: { text: "Approve the agent's permissions again.", fix: "setup" },
  GRANT_EXPIRING: { text: "Renew the permissions.", fix: "setup" },
  APPROVAL_BACKLOG: { text: "Approve or reject what is waiting.", fix: "approvals" },
  CAP_NEAR_LIMIT: { text: "Raise the spending cap, or wait for the new period.", fix: "monitoring" },
  PROHIBITED_ATTEMPT: { text: "Acknowledge it. It clears 24 hours after the last attempt." },
  TELEMETRY_UNKNOWN: { text: "Nothing to do: it clears the next time an agent runs." },
};
