/** Pure rules for the rest of the fraud console (propose, queries, blocklist, graph, quality). The cell decides every change; these keep the screens honest. */
import type { FraudBlockEntry, FraudGraph, FraudQuery, FraudQueryParams } from "@zoiko/api-client";

export const QUERY_STATE: Record<string, { label: string; tone: "ok" | "warn" | "danger" | "neutral" | "info" }> = {
  DRAFT: { label: "Draft", tone: "neutral" },
  IN_REVIEW: { label: "Waiting for a second person", tone: "warn" },
  PUBLISHED: { label: "Published", tone: "ok" },
  REJECTED: { label: "Rejected", tone: "danger" },
  RETIRED: { label: "Retired", tone: "neutral" },
};

export const BLOCK_STATE: Record<string, { label: string; tone: "ok" | "warn" | "danger" | "neutral" | "info" }> = {
  PROPOSED: { label: "Waiting for a second person", tone: "warn" },
  ACTIVE: { label: "In force", tone: "ok" },
  CHALLENGED: { label: "Challenged", tone: "danger" },
  REMOVED: { label: "Removed", tone: "neutral" },
  EXPIRED: { label: "Expired", tone: "neutral" },
  REJECTED: { label: "Rejected", tone: "neutral" },
};

export const BLOCK_REASONS = [
  { id: "CONFIRMED_REPEAT_ABUSE", label: "Confirmed repeat abuse (180 days)" },
  { id: "CONFIRMED_COORDINATED_ABUSE", label: "Confirmed coordinated abuse (365 days)" },
];
export const PROPOSAL_TYPES = [
  { id: "temporary_hold", label: "Temporary hold" },
  { id: "enhanced_review", label: "Enhanced review" },
];
export const EDGE_TYPES = ["EXACT_REFERENCE", "DEVICE", "DOCUMENT", "PAYMENT", "ADDRESS", "PHONE", "IMAGE_SIMILARITY"];
export const STRENGTHS = ["STRONG", "MEDIUM", "WEAK"];
export const RISKS = ["HIGH", "MEDIUM", "LOW"];

/** A second person only: the maker is never offered the decision, and an in-force entry can only be challenged or removed. */
export function queryButtons(q: Pick<FraudQuery, "status" | "maker" | "replay_current">, me: string | null) {
  const mine = me !== null && q.maker === me;
  return {
    replay: q.status === "DRAFT",
    submit: q.status === "DRAFT" && q.replay_current,
    approve: q.status === "IN_REVIEW" && !mine,
    reject: q.status === "IN_REVIEW" && !mine,
    retire: q.status === "PUBLISHED",
  };
}

export function blockButtons(e: Pick<FraudBlockEntry, "status" | "maker">, me: string | null) {
  const mine = me !== null && e.maker === me;
  return {
    approve: e.status === "PROPOSED" && !mine,
    reject: e.status === "PROPOSED" && !mine,
    challenge: e.status === "ACTIVE" || e.status === "PROPOSED",
    resolve: e.status === "CHALLENGED" && !mine,
    remove: e.status === "ACTIVE" && !mine,
  };
}

/** Only fields the cell accepts; empty ones are left out so the cell's own defaults apply. A weak-only link list is refused by the cell, so say so before sending. */
export function buildQueryParams(f: { types: string[]; minStrength: string; minSessions: string; windowDays: string; risk: string; both: boolean }): { params: FraudQueryParams; problem: string | null } {
  const params: FraudQueryParams = {};
  if (f.types.length) params.edge_types = f.types;
  if (f.minStrength) params.min_strength = f.minStrength;
  const num = (v: string) => (v.trim() === "" ? null : Number(v));
  const ms = num(f.minSessions);
  const wd = num(f.windowDays);
  if (ms !== null) {
    if (!Number.isInteger(ms) || ms < 1) return { params, problem: "Minimum sessions is a whole number, 1 or more." };
    params.min_sessions = ms;
  }
  if (wd !== null) {
    if (!Number.isInteger(wd) || wd < 1) return { params, problem: "Window is a whole number of days, 1 or more." };
    params.window_days = wd;
  }
  if (f.risk) params.risk_class = f.risk;
  if (f.both) params.require_corroboration = true;
  const weak = f.types.filter((t) => ["ADDRESS", "PHONE", "IMAGE_SIMILARITY", "PAYMENT"].includes(t));
  if (weak.length && (weak.length === f.types.length || !f.both)) return { params, problem: "A weak or look-alike link may only be used together with a stronger one, and only when you tick the corroboration box." };
  return { params, problem: null };
}

/** The proposal's end time: a proposal must lapse, never run forever. */
export function expiryFromDays(days: number, now = new Date()): string {
  return new Date(now.getTime() + days * 86_400_000).toISOString();
}

/** Parse one-per-line or comma-separated targets, drop blanks and duplicates; the cell takes at most 60. */
export function parseTargets(text: string): { ids: string[]; problem: string | null } {
  const ids = [...new Set(text.split(/[\s,]+/).map((s) => s.trim()).filter(Boolean))];
  if (ids.length === 0) return { ids, problem: "Name at least one session." };
  if (ids.length > 60) return { ids, problem: "A proposal names at most 60 sessions." };
  return { ids, problem: null };
}

export type Placed = { id: string; x: number; y: number; seed: boolean; outcome: string };
/** Nodes round a circle with the seed in the middle. A picture of leads, not of guilt: weak links are drawn dashed. */
export function layoutGraph(g: Pick<FraudGraph, "nodes" | "edges">, size = 360) {
  const c = size / 2;
  const others = g.nodes.filter((n) => !n.is_seed);
  const pos = new Map<string, Placed>();
  g.nodes.filter((n) => n.is_seed).forEach((n) => pos.set(n.id, { id: n.id, x: c, y: c, seed: true, outcome: n.outcome }));
  others.forEach((n, i) => {
    const a = (2 * Math.PI * i) / Math.max(others.length, 1);
    pos.set(n.id, { id: n.id, x: c + (c - 24) * Math.cos(a), y: c + (c - 24) * Math.sin(a), seed: false, outcome: n.outcome });
  });
  const lines = g.edges.flatMap((e) => {
    const a = pos.get(e.nodes[0]);
    const b = pos.get(e.nodes[1]);
    return a && b ? [{ id: e.edge_id, x1: a.x, y1: a.y, x2: b.x, y2: b.y, weak: e.weak_only || e.strength === "WEAK", type: e.type }] : [];
  });
  return { nodes: [...pos.values()], lines };
}

/** A share is a number only when the cell shows one; "not shown" and small groups stay words. */
export function shareText(v: number | string | null | undefined): string {
  if (v === null || v === undefined) return "not available";
  if (typeof v === "number") return `${Math.round(v * 100)}%`;
  return v;
}

export const SOURCE_STATE: Record<string, string> = {
  FRESH: "Up to date",
  STALE: "Gone quiet: missing data, not less risk",
  NO_DATA: "No data yet",
  NOT_ENABLED: "Not switched on",
};
