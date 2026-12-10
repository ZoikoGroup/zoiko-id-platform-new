import type { VerifyApiInsights } from "@zoiko/api-client";

/** Plain words for the reason codes a company sees on its decisions. A code that is not listed is shown as it is, never hidden. */
const REASON_TEXT: Record<string, string> = {
  FACE_MATCHES_DOCUMENT_PHOTO: "The face matched the document photograph",
  FACE_NOT_FOUND_OR_UNCLEAR: "No clear face in the live photograph",
  FACE_DOES_NOT_MATCH_DOCUMENT_PHOTO: "The face did not match the document photograph",
  LIVENESS_NOT_CONFIRMED: "The head-turn instructions were not followed",
  DOCUMENT_EXPIRED: "The document had expired",
  DOCUMENT_UNREADABLE: "The document could not be read",
  DETAILS_DO_NOT_MATCH_DOCUMENT: "The typed details were not on the document",
  ATTEMPTS_USED_UP: "The customer ran out of tries",
  ENGINE_UNAVAILABLE: "The checking service was not available",
};
export const reasonText = (code: string): string => REASON_TEXT[code] ?? code;

export const WINDOWS: { id: number; label: string }[] = [
  { id: 7, label: "Last 7 days" },
  { id: 30, label: "Last 30 days" },
  { id: 90, label: "Last 90 days" },
];

/** Each step of the journey, how many reached it and what share of the people who made it to the step before it. The first has no step before it. */
export function funnelRows(i: VerifyApiInsights): { stage: string; label: string; count: number; ofPrevious: number | null; ofFirst: number | null }[] {
  const first = i.stages[0]?.count ?? 0;
  return i.stages.map((s, n) => {
    const prev = n === 0 ? null : i.stages[n - 1]!.count;
    return { stage: s.stage, label: s.label, count: s.count, ofPrevious: prev === null || prev === 0 ? null : s.count / prev, ofFirst: first === 0 ? null : s.count / first };
  });
}

/** The step where the most people stop: the biggest loss from one step to the next, with how many. Null when nobody was lost or nothing started. */
export function biggestDrop(i: VerifyApiInsights): { from: string; to: string; lost: number } | null {
  let best: { from: string; to: string; lost: number } | null = null;
  for (let n = 1; n < i.stages.length; n++) {
    const lost = i.stages[n - 1]!.count - i.stages[n]!.count;
    if (lost > 0 && (!best || lost > best.lost)) best = { from: i.stages[n - 1]!.label, to: i.stages[n]!.label, lost };
  }
  return best;
}

/** How long it usually takes from opening the link to the answer, in words. */
export function medianText(seconds: number | null): string {
  if (seconds === null) return "-";
  if (seconds < 90) return `${seconds} seconds`;
  return `${Math.round(seconds / 60)} minutes`;
}

/** The head-turn check, in a sentence, or null when it was never used in the period. */
export function challengeText(c: VerifyApiInsights["challenge"]): string | null {
  const total = c.passed + c.not_confirmed;
  if (total === 0) return null;
  return `${c.passed} of ${total} customers who reached an answer with the head-turn check followed the instructions.`;
}

/** The small line under each step's name, saying what its percentage is a share of. */
const STEP_NOTE: Record<string, string> = { created: "Starting point", opened: "of the links made", started: "of those who opened", decided: "of those who started" };
export const stepNote = (stage: string): string => STEP_NOTE[stage] ?? "";

/** The note between two steps: how many were lost on the way into `stage`, in words. */
export function dropText(stage: string, lost: number): string {
  if (lost <= 0) return "No one left here";
  if (stage === "opened") return `${lost} did not open the link`;
  if (stage === "started") return `${lost} left before the photographs`;
  if (stage === "decided") return `${lost} left before an answer`;
  return `${lost} left here`;
}

/** Whether a reason is good news (the face matched) or a reason a check did not pass. */
export const reasonTone = (code: string): "ok" | "warn" => (code === "FACE_MATCHES_DOCUMENT_PHOTO" ? "ok" : "warn");
