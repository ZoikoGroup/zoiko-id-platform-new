/** The identity-verification plan tiers: what an operator types, checked before it is sent (the cell checks everything again). Pure: no network, no clock. */

export type TierDraft = { charge: string; minimum: string };

/** Why this price cannot be saved yet, or null. */
export function tierProblem(d: TierDraft): string | null {
  const charge = d.charge.trim();
  const minimum = d.minimum.trim();
  if (!/^\d{1,6}(\.\d{1,6})?$/.test(charge)) return "Give the price per verification as a number with up to 6 decimals, for example 1.29.";
  if (Number(charge) <= 0) return "The price per verification must be above zero.";
  if (Number(charge) > 100_000) return "The price per verification is at most 100,000.";
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(minimum)) return "Give the monthly minimum as an amount with up to 2 decimals, for example 149.";
  if (Number(minimum) > 1_000_000) return "The monthly minimum is at most 1,000,000.";
  return null;
}

/** Whether the typed values differ from the price now in force. */
export function tierChanged(d: TierDraft, now: { charge: string; minimum_monthly: string }): boolean {
  return Number(d.charge) !== Number(now.charge) || Number(d.minimum) !== Number(now.minimum_monthly);
}

/** What a month costs: the greater of the checks times the price and the minimum, in cents so nothing drifts. */
export function monthTotal(charge: string, minimum: string, checks: number): { total: string; minimumApplied: boolean } {
  const usage = Math.round(Number(charge) * checks * 100);
  const floor = Math.round(Number(minimum) * 100);
  const total = Math.max(usage, floor);
  return { total: (total / 100).toFixed(2), minimumApplied: usage < floor };
}

/** One sentence that shows what the price means, so a wrong digit is easy to see. */
export function previewSentence(d: TierDraft, currency: string, checks = 600): string | null {
  if (tierProblem(d)) return null;
  const { total, minimumApplied } = monthTotal(d.charge, d.minimum, checks);
  return `A company doing ${checks} checks a month would pay ${currency} ${total}${minimumApplied ? " (the monthly minimum applies)" : ""}.`;
}
