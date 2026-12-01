/** The identity-verification plans a company can choose: where each stands against the plan it already has, and what it costs for a sample month. Pure: no network, no clock. */

import type { VerifyPlanPrice, VerifyPlanRow } from "@zoiko/api-client";

export type PlanState = "current" | "choose" | "bigger" | "smaller";

/** `current`: the plan already paid for. `choose`: no plan yet. `bigger`: a move up, which is bought here. `smaller`: takes effect at the end of a period, so it is arranged with the team. */
export function planState(plan: VerifyPlanPrice, active: VerifyPlanRow | null): PlanState {
  if (!active) return "choose";
  if (active.tier === plan.tier) return "current";
  return Number(plan.minimum_monthly) > Number(active.minimum_monthly) ? "bigger" : "smaller";
}

/** Whether a Buy button is offered, and if not, why, in words. */
export function buyNotice(state: PlanState, paymentEnabled: boolean, mayPay: boolean): string | null {
  if (state === "current") return "Your plan.";
  if (state === "smaller") return "A move to a smaller plan takes effect at the end of your billing period, so it cannot be bought here.";
  if (!paymentEnabled) return "Paying online is not set up yet.";
  if (!mayPay) return "Only an owner or billing admin can buy a plan.";
  return null;
}

/** A month at this plan: the greater of the checks times the price and the monthly minimum, in cents so nothing drifts. */
export function sampleMonth(plan: Pick<VerifyPlanPrice, "charge" | "minimum_monthly">, checks: number): { total: string; minimumApplied: boolean } {
  const usage = Math.round(Number(plan.charge) * checks * 100);
  const floor = Math.round(Number(plan.minimum_monthly) * 100);
  return { total: (Math.max(usage, floor) / 100).toFixed(2), minimumApplied: usage < floor };
}

/** The number of checks above which the plan's price per check, not its minimum, sets the month. */
export function breakEvenChecks(plan: Pick<VerifyPlanPrice, "charge" | "minimum_monthly">): number {
  const charge = Number(plan.charge);
  return charge > 0 ? Math.ceil(Number(plan.minimum_monthly) / charge) : 0;
}

export function moneyText(amount: string, currency: string): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency, minimumFractionDigits: 2, maximumFractionDigits: 6 }).format(Number(amount));
}

/** Billing details are needed when the company has no billing account: a legal name, and a two-letter country. */
export function detailsProblem(legalName: string, country: string): string | null {
  if (legalName.trim().length < 2) return "Enter the company's legal name.";
  if (!/^[A-Za-z]{2}$/.test(country.trim())) return "Enter the country as two letters, for example GB.";
  return null;
}
