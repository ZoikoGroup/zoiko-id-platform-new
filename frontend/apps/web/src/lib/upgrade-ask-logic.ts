/** The codes that mean "your plan does not allow this" or "you have used what your plan includes". The cell sends them with an HTTP refusal; each one is a reason to offer a plan request. */
export const UPGRADE_CODES: ReadonlySet<string> = new Set(["ENTITLEMENT_REQUIRED", "PLAN_LIMIT", "LIMIT_REACHED", "USAGE_LIMIT", "QUOTA_EXHAUSTED", "QUOTA_EXCEEDED", "QUOTA_REACHED"]);

export const isUpgradeCode = (code: string): boolean => UPGRADE_CODES.has(code);

/** The plan to ask for: the next one up the published list from the company's own plan. Nothing is offered from the top of the list, or when the company's plan is not on it. */
export function nextPlan<T extends { plan: string }>(plans: readonly T[], current: string | undefined): T | null {
  if (!current) return null;
  const at = plans.findIndex((p) => p.plan === current);
  if (at < 0) return null;
  return plans[at + 1] ?? null;
}

/** What the request says to the team, so they can see what the company was trying to do. The reason is the cell's own sentence, never anything typed into a tool or a customer's data. */
export function askNote(reason: string, extra: string): string {
  const why = reason.trim() ? `Asked for an upgrade because: ${reason.trim()}` : "Asked for an upgrade.";
  const more = extra.trim();
  return (more ? `${why}\n${more}` : why).slice(0, 1000);
}
