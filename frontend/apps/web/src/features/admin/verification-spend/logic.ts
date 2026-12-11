import type { VerificationBudget, VerifyPlanStanding } from "@zoiko/api-client";

export const SPEND_KEY = ["verification-spend"];

const SCALE = 6;
const LIMIT = /^\d{1,13}(\.\d{1,6})?$/;

export type Parsed = { ok: true; limit: string; currency: string } | { ok: false; reason: string };

/** What the person typed, checked the way the platform checks it: a plain decimal (no sign, no exponent, at most six places) and a three-letter currency. Money is never a float. */
export function parseBudget(limitText: string, currencyText: string): Parsed {
  const limit = limitText.trim();
  const currency = currencyText.trim().toUpperCase();
  if (!LIMIT.test(limit)) return { ok: false, reason: "Enter the limit as a plain number, for example 2500 or 2500.50 (at most six decimal places)." };
  if (!/^[A-Z]{3}$/.test(currency)) return { ok: false, reason: "Enter the currency as three letters, for example GBP." };
  return { ok: true, limit, currency };
}

/** A decimal string as a whole number of millionths, so two amounts compare exactly. */
export function micros(amount: string): bigint {
  const [whole = "0", frac = ""] = amount.split(".");
  return BigInt(whole) * 10n ** BigInt(SCALE) + BigInt(frac.padEnd(SCALE, "0").slice(0, SCALE));
}

/** How much of the limit is used, as a whole percent from 0 to 100 for display. A limit of zero is fully used by definition. */
export function percentUsed(spent: string, limit: string): number {
  const l = micros(limit);
  if (l === 0n) return 100;
  const p = Number((micros(spent) * 100n) / l);
  return Math.max(0, Math.min(100, p));
}

export type Standing = { tone: "ok" | "warn" | "danger" | "neutral"; title: string; text: string };

/** The one sentence a finance owner needs: is anything blocked, is it close, or is there no limit at all. */
export function standing(view: VerificationBudget | undefined): Standing {
  if (!view) return { tone: "neutral", title: "Loading", text: "" };
  if (!view.budget) {
    return { tone: "neutral", title: "No monthly limit is set", text: "Verifications are not stopped by spend. Set a limit below if you want them to be." };
  }
  const { monthly_limit: limit, currency } = view.budget;
  const spent = view.spent ?? "0";
  if (view.exceeded) {
    return { tone: "danger", title: "The monthly limit is reached", text: `${spent} of ${limit} ${currency} is used, so no new verification starts this month. Verifications already started still finish.` };
  }
  const pct = percentUsed(spent, limit);
  if (pct >= 80) return { tone: "warn", title: "Close to the monthly limit", text: `${spent} of ${limit} ${currency} is used (${pct}%).` };
  return { tone: "ok", title: "Within the monthly limit", text: `${spent} of ${limit} ${currency} is used (${pct}%).` };
}

const PROBLEMS: Record<string, string> = {
  BUDGET_INVALID: "That limit or currency is not accepted. Use a plain number and a three-letter currency.",
  PROTECTED_ACTION_DENIED: "Your authority does not include managing the verification budget. Ask an owner to grant it.",
  VERIFICATION_BUDGET_EXCEEDED: "The monthly limit is reached, so new verifications are paused until next month or until the limit is raised.",
};

export function problemText(code: string): string {
  return PROBLEMS[code.toUpperCase()] ?? code;
}

/** Outcome words for the usage table. */
export function outcomeText(status: string, outcome: string | null): string {
  return outcome ? `${status.toLowerCase().replaceAll("_", " ")}, ${outcome.toLowerCase().replaceAll("_", " ")}` : status.toLowerCase().replaceAll("_", " ");
}

/** A decimal amount as whole minor units (cents), rounded half up, for the shared Money display. Never goes through a float. */
export function minorOf(amount: string): number {
  const m = micros(amount); // millionths
  return Number((m + 5_000n) / 10_000n);
}

/** A decimal string as people write money: no trailing zeros beyond the cent (0.950000 reads 0.95, 5 reads 5.00). Exact, never through a float. */
export function plainAmount(amount: string): string {
  const [whole = "0", frac = ""] = amount.split(".");
  const trimmed = frac.replace(/0+$/, "");
  return `${whole}.${trimmed.padEnd(2, "0")}`;
}

export type PlanMeter = {
  /** Whole percent of the credit already used, 0 to 100. */
  pct: number;
  tone: "brand" | "warn";
  /** The one sentence that says where the company stands and what happens next. */
  title: string;
  text: string;
};

/** How the credit stands. Beyond the credit is never a stop: the checks carry on and the difference is settled monthly, so it is a warning and never an error. */
export function planMeter(view: VerifyPlanStanding | undefined): PlanMeter | null {
  const st = view?.standing;
  if (!view || !st || !view.plan) return null;
  const total = micros(st.credit_total);
  const pct = total === 0n ? 100 : Math.max(0, Math.min(100, Number((micros(st.credit_used) * 100n) / total)));
  const cur = view.plan.currency;
  if (micros(st.amount_beyond_credit) > 0n) {
    return {
      pct: 100,
      tone: "warn",
      title: "You are beyond your monthly credit",
      text: `${st.checks_beyond_credit ?? 0} checks (${st.amount_beyond_credit} ${cur}) are above the ${st.credit_total} ${cur} you paid. Nothing is blocked: the difference is settled after the month ends.`,
    };
  }
  if (st.credit_remaining === "0.00" || micros(st.credit_remaining) === 0n) {
    return { pct: 100, tone: "warn", title: "Your monthly credit is used up", text: "The next check is above your credit. Nothing is blocked: anything beyond it is settled after the month ends." };
  }
  if (pct >= 80) {
    return { tone: "warn", pct, title: "Close to your monthly credit", text: `${st.credit_remaining} ${cur} of credit and ${st.checks_remaining ?? 0} checks are left this month.` };
  }
  return { tone: "brand", pct, title: "Within your monthly credit", text: `${st.credit_remaining} ${cur} of credit and ${st.checks_remaining ?? 0} checks are left this month.` };
}

/** "5 days left" / "ends today", from the cell's own count. */
export function daysLeftText(days: number): string {
  if (days <= 0) return "ends today";
  return days === 1 ? "1 day left" : `${days} days left`;
}
