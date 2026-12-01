/** The monthly settlement of identity-verification checks: which months an operator may settle, and how a result reads. Pure: no network, no clock of its own. */

/** The months that have ended, newest first, as `YYYY-MM`. The current month is never settleable: it is still running. */
export function endedMonths(now: Date, count = 6): string[] {
  const out: string[] = [];
  let y = now.getUTCFullYear();
  let m = now.getUTCMonth(); // 0-based: this month is m, so the last ended month is m - 1
  for (let i = 0; i < count; i++) {
    m -= 1;
    if (m < 0) {
      m = 11;
      y -= 1;
    }
    out.push(`${y}-${String(m + 1).padStart(2, "0")}`);
  }
  return out;
}

export type SettlementRow = { status: string; amount_due: string; skipped?: boolean };

/** How a settlement ended, in words an operator would say. */
export function statusLabel(row: SettlementRow): { label: string; tone: "ok" | "info" | "danger" | "neutral" } {
  if (row.skipped) return { label: "Already settled", tone: "neutral" };
  if (row.status === "PAID") return { label: "Charged", tone: "ok" };
  if (row.status === "NOTHING_DUE") return { label: "Nothing to charge", tone: "info" };
  return { label: "Charge failed", tone: "danger" };
}

/** What a failure code means to a person. An unknown code is shown as itself, never hidden. */
export function failureText(code: string | null): string {
  switch (code) {
    case "NO_PAYMENT_CUSTOMER":
      return "The company has no saved payment method.";
    case "CARD_DECLINED":
      return "The card was declined.";
    case "PROVIDER_UNAVAILABLE":
      return "The payment provider could not be reached. Run it again.";
    case null:
      return "";
    default:
      return code;
  }
}

/** Whether a run changed anything worth telling the operator about. */
export function runHeadline(r: { charged: number; failed: number; nothing_due: number; already_settled: number; companies: number }): string {
  if (r.companies === 0) return "No company had an identity verification plan in that month.";
  const parts = [`${r.charged} charged`, `${r.nothing_due} with nothing to charge`];
  if (r.failed) parts.push(`${r.failed} failed`);
  if (r.already_settled) parts.push(`${r.already_settled} already settled`);
  return `${r.companies} ${r.companies === 1 ? "company" : "companies"}: ${parts.join(", ")}.`;
}
