/** The plain-language side of the identity verification overview: the success rate, and the short list of things that need attention. Pure, so a test can read it. */

export type Counts = { sessions_started: number; verified: number; not_verified: number; inconclusive: number };

/** The share of decided verifications that ended verified. Verifications still open are not counted: they have no answer yet. Null when nothing is decided. */
export function successRate(c: Pick<Counts, "verified" | "not_verified" | "inconclusive">): number | null {
  const decided = c.verified + c.not_verified + c.inconclusive;
  return decided === 0 ? null : c.verified / decided;
}

export const percent = (r: number | null): string => (r === null ? "-" : `${Math.round(r * 100)}%`);

/** A verification that nobody has finished: the person has not opened the link, or is part way through it. */
const OPEN = new Set(["created", "ready", "opened", "capture_started", "submitted", "processing", "action_required"]);
export const isWaiting = (status: string): boolean => OPEN.has(status);

export type Note = { tone: "warn" | "info" | "ok"; text: string; go?: { tab: string; label: string } };

export function attention(a: { productionOpen: boolean; activeWebhooks: number; waiting: number; inconclusive: number; verified: number }): Note[] {
  const notes: Note[] = [];
  if (!a.productionOpen) notes.push({ tone: "info", text: "Production is closed. Real customers cannot be verified yet.", go: { tab: "verify-api", label: "See what is needed" } });
  if (a.activeWebhooks === 0) notes.push({ tone: "warn", text: "No webhook is active, so results will not reach your server by themselves.", go: { tab: "endpoints", label: "Set up a webhook" } });
  if (a.waiting > 0) notes.push({ tone: "info", text: a.waiting === 1 ? "1 verification is waiting for a person to finish it." : `${a.waiting} verifications are waiting for a person to finish them.` });
  if (a.inconclusive > 0) {
    notes.push({
      tone: "warn",
      text: a.inconclusive === 1 ? "1 verification ended without an answer. Open it to see why." : `${a.inconclusive} verifications ended without an answer. Open them to see why.`,
      go: { tab: "results", label: "Open the verifications" },
    });
  }
  if (notes.length === 0 && a.verified > 0) notes.push({ tone: "ok", text: "Everything is working: production is open, results reach your server, and nothing is waiting." });
  return notes;
}

export type MonthCounts = Counts & { review_required: number; canceled: number; expired: number };

/** Live verifications started this month that have no answer yet and did not expire or get cancelled. Never below zero. */
export function stillOpen(c: MonthCounts): number {
  return Math.max(0, c.sessions_started - c.verified - c.not_verified - c.inconclusive - c.review_required - c.canceled - c.expired);
}

/** The sentence at the top of the dashboard: how many started this month, the success rate, and what is left, built only from the counts. */
export function monthSummary(c: MonthCounts, stepsLeft: number | null): { title: string; detail: string } {
  const n = c.sessions_started;
  const rate = successRate(c);
  const title =
    n === 0
      ? "No live verifications have started this month yet."
      : `${n} verification${n === 1 ? "" : "s"} started this month: ${rate === null ? "none has ended yet." : `${percent(rate)} of those that ended were verified.`}`;
  const open = stillOpen(c);
  const parts: string[] = [];
  if (c.verified) parts.push(`${c.verified} verified`);
  if (c.not_verified) parts.push(`${c.not_verified} refused`);
  if (c.inconclusive) parts.push(`${c.inconclusive} ended without an answer`);
  if (c.review_required) parts.push(`${c.review_required} with a reviewer`);
  if (open) parts.push(`${open} ${open === 1 ? "is" : "are"} still open`);
  const counts = parts.length === 0 ? "" : parts.length === 1 ? `${cap(parts[0]!)}.` : `${cap(parts.slice(0, -1).join(", "))} and ${parts[parts.length - 1]}.`;
  const steps = stepsLeft ? ` Your first verification has ${stepsLeft} step${stepsLeft === 1 ? "" : "s"} left.` : "";
  return { title, detail: `${counts}${steps}`.trim() };
}
const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
