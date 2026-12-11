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

export type Note = { tone: "warn" | "info" | "ok"; title: string; detail?: string; go?: { tab: string; label: string } };

export function attention(a: { productionOpen: boolean; activeWebhooks: number; waiting: number; inconclusive: number; verified: number }): Note[] {
  const notes: Note[] = [];
  if (!a.productionOpen) notes.push({ tone: "info", title: "Production is closed.", detail: "Real customers cannot be verified yet.", go: { tab: "verify-api", label: "See what is needed" } });
  if (a.activeWebhooks === 0) notes.push({ tone: "warn", title: "No webhook is active.", detail: "Results will not reach your server by themselves.", go: { tab: "endpoints", label: "Set up a webhook" } });
  if (a.waiting > 0) {
    notes.push({
      tone: "info",
      title: a.waiting === 1 ? "1 verification is waiting for a person to finish it." : `${a.waiting} verifications are waiting for a person to finish them.`,
      detail: "Customers who have not yet completed the photographs.",
      go: { tab: "results", label: "See them" },
    });
  }
  if (a.inconclusive > 0) {
    notes.push({
      tone: "warn",
      title: a.inconclusive === 1 ? "1 verification ended without an answer." : `${a.inconclusive} verifications ended without an answer.`,
      detail: a.inconclusive === 1 ? "Open it to see why." : "Open them to see why.",
      go: { tab: "results", label: "Open the verifications" },
    });
  }
  if (notes.length === 0 && a.verified > 0) notes.push({ tone: "ok", title: "Everything is working.", detail: "Production is open, results reach your server, and nothing is waiting." });
  return notes;
}

function joinWords(parts: string[]): string {
  if (parts.length <= 1) return parts[0] ?? "";
  return `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

/** What the newest verifications add up to, in one sentence and three counts: finished, without an answer, and still with the customer. Anything else (expired, cancelled, with a reviewer) is counted as "ended another way" so the numbers always add up. */
export function recentSummary(items: { status: string }[]): { title: string; body: string; finished: number; waiting: number; noAnswer: number; other: number } {
  const finished = items.filter((s) => s.status === "completed").length;
  const noAnswer = items.filter((s) => s.status === "inconclusive").length;
  const waiting = items.filter((s) => isWaiting(s.status)).length;
  const other = items.length - finished - noAnswer - waiting;
  if (!items.length) return { title: "No verifications yet.", body: "Start one from your project, or run a test in the Test tab.", finished, waiting, noAnswer, other };
  const parts: string[] = [];
  if (finished) parts.push(`${finished} finished`);
  if (noAnswer) parts.push(`${noAnswer} without an answer`);
  if (waiting) parts.push(`${waiting} still with the customer`);
  if (other) parts.push(`${other} ended another way`);
  return {
    title: `Showing ${items.length} recent verification${items.length === 1 ? "" : "s"}: ${joinWords(parts)}.`,
    body: "Select a row to see how it was decided. Use the quick filters to narrow the list.",
    finished,
    waiting,
    noAnswer,
    other,
  };
}
