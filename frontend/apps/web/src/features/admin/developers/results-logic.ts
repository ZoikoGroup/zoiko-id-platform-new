import type { VerifyApiDecision } from "@zoiko/api-client";

/** The plain-language side of the Results card (CR-155). The cell checks everything again. */

export const OUTCOME_LABEL: Record<string, { label: string; tone: "ok" | "danger" | "warn" | "neutral" }> = {
  verified: { label: "Verified", tone: "ok" },
  not_verified: { label: "Not verified", tone: "danger" },
  inconclusive: { label: "No answer", tone: "warn" },
  review_required: { label: "Needs a reviewer", tone: "warn" },
};

export const CHECK_LABEL: Record<string, string> = {
  document_authenticity: "ID document",
  face_match: "Face match",
};

export const STATUS_FILTERS: { id: string; label: string }[] = [
  { id: "", label: "Any state" },
  { id: "ready", label: "Waiting for the customer" },
  { id: "opened", label: "Customer opened the link" },
  { id: "manual_review", label: "With a reviewer" },
  { id: "completed", label: "Finished" },
  { id: "inconclusive", label: "No answer" },
  { id: "expired", label: "Ran out of time" },
  { id: "canceled", label: "Canceled" },
];

export const ENVIRONMENT_FILTERS: { id: string; label: string }[] = [
  { id: "", label: "Sandbox and live" },
  { id: "sandbox", label: "Sandbox tests" },
  { id: "production", label: "Live" },
];

export const checkLabel = (m: string): string => CHECK_LABEL[m] ?? m.replace(/_/g, " ");
/** The face similarity as a line for the company's administrators, or null when none was measured: "Similarity 0.62 (needed 0.36): above the line". The customer never sees this. */
export function scoreLine(c: { score?: string; threshold?: string }): string | null {
  const s = Number(c.score);
  if (c.score === undefined || !Number.isFinite(s)) return null;
  const t = Number(c.threshold);
  if (c.threshold === undefined || !Number.isFinite(t)) return `Similarity ${s.toFixed(2)}`;
  return `Similarity ${s.toFixed(2)} (needed ${t.toFixed(2)}): ${s >= t ? "above" : "below"} the line`;
}
export const RISK_LEVEL: Record<string, { label: string; tone: "ok" | "danger" | "warn" | "neutral" }> = {
  LOW: { label: "Low risk", tone: "ok" },
  MEDIUM: { label: "Medium risk", tone: "warn" },
  HIGH: { label: "High risk", tone: "danger" },
  NOT_ENOUGH_SIGNALS: { label: "Not enough signals", tone: "neutral" },
};
export const riskLevel = (l: string): { label: string; tone: "ok" | "danger" | "warn" | "neutral" } => RISK_LEVEL[l] ?? { label: l, tone: "neutral" };
export const STRENGTH: Record<number, { label: string; tone: "ok" | "danger" | "warn" | "neutral"; share: number }> = {
  1: { label: "Minor", tone: "neutral", share: 0.34 },
  2: { label: "Moderate", tone: "warn", share: 0.67 },
  3: { label: "Strong", tone: "danger", share: 1 },
};
export const strengthOf = (w: number | undefined): { label: string; tone: "ok" | "danger" | "warn" | "neutral"; share: number } => STRENGTH[w ?? 1] ?? STRENGTH[1]!;

/** Where the face score sits on a 0 to 1 track, and where the matching line is. Null when no score was measured. */
export function faceGauge(score?: string, threshold?: string): { score: number; line: number; passed: boolean; gap: number } | null {
  const s = Number(score);
  const t = Number(threshold);
  if (score === undefined || threshold === undefined || !Number.isFinite(s) || !Number.isFinite(t)) return null;
  const clamp = (n: number) => Math.min(1, Math.max(0, n));
  return { score: clamp(s), line: clamp(t), passed: s >= t, gap: Number(Math.abs(s - t).toFixed(3)) };
}

export const NOT_CHECKED: Record<string, string> = { DEVICE: "the device", NETWORK: "the network", DOCUMENT_AUTHENTICITY: "whether the document is genuine" };

export const outcomeLabel = (o: string): { label: string; tone: "ok" | "danger" | "warn" | "neutral" } => OUTCOME_LABEL[o] ?? { label: o, tone: "neutral" };

/** The reference exactly as typed, trimmed. It is matched exactly, never searched, so a partial reference finds nothing. */
export const cleanReference = (v: string): string | undefined => {
  const t = v.trim();
  return t === "" ? undefined : t;
};

/** What each decision in a history says, newest first, so the current answer is on top and the earlier ones follow. */
export function historyLines(decisions: VerifyApiDecision[]): { id: string; text: string; current: boolean }[] {
  const ordered = [...decisions].sort((a, b) => b.decision_version - a.decision_version);
  return ordered.map((d, i) => ({
    id: d.decision_id,
    current: i === 0,
    text: `Version ${d.decision_version}: ${outcomeLabel(d.outcome).label}${d.supersedes_decision_id ? ` (replaced version ${d.decision_version - 1})` : ""}`,
  }));
}

const REFUSALS: Record<string, string> = {
  DETAILS_DO_NOT_MATCH_DOCUMENT: "Refused: the name (or number, or date of birth) typed was not found on the document photograph.",
  DOCUMENT_NAME_NOT_READ: "Refused: the document photograph could not be read well enough to find the name.",
};

/** What a kept photograph's refusal means, in words. A photograph that reached a decision has no refusal; an unknown code still says it was refused. */
export function photoOutcome(m: { result?: string; reason_code?: string | null }): { refused: boolean; text: string } {
  if (m.result !== "REFUSED") return { refused: false, text: "" };
  return { refused: true, text: (m.reason_code && REFUSALS[m.reason_code]) || "Refused before a decision was made." };
}
