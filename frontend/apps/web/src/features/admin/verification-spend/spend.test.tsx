/**
 * The verification spend page shows where the company stands in its plan: what is spent, the credit and checks left, and what is beyond the credit.
 * Only the network is stood in for; the shared UI components and the page's own figures are the real ones.
 */
import type { VerifyPlanStanding } from "@zoiko/api-client";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const answers = vi.hoisted(() => ({ plan: undefined as unknown, error: undefined as unknown }));

vi.mock("@/lib/cell", () => ({
  useCellQuery: (key: string[]) => {
    const kind = key[key.length - 1];
    if (kind === "plan") return { data: answers.plan, error: answers.error, isError: Boolean(answers.error), isPending: false, fetchStatus: "idle" };
    return { data: undefined, error: null, isError: false, isPending: false, fetchStatus: "idle" };
  },
  useCellMutation: () => ({ mutate: () => undefined, isPending: false, error: null }),
  ApiErrorView: () => <div role="alert">error</div>,
}));

import { VerificationSpendPage } from "./spend";

afterEach(() => {
  cleanup();
  answers.plan = undefined;
  answers.error = undefined;
});

function view(over: Partial<VerifyPlanStanding> = {}, figures: Partial<NonNullable<VerifyPlanStanding["standing"]>> = {}): VerifyPlanStanding {
  return {
    month: "2026-12",
    period_start: "2026-12-01",
    period_end: "2026-12-31",
    days_left: 20,
    plan: { subscription_id: "s", tier: "essentials", name: "Essentials", status: "ACTIVE", currency: "GBP", charge: "0.95", minimum_monthly: "49.00", activated_at: "2026-12-01T00:00:00Z" },
    checks_used: 20,
    standing: {
      checks_used: 20,
      spent: "19.00",
      credit_total: "49.00",
      credit_used: "19.00",
      credit_remaining: "30.00",
      checks_included: 51,
      checks_remaining: 31,
      checks_beyond_credit: 0,
      amount_beyond_credit: "0.00",
      month_charge: "49.00",
      ...figures,
    },
    settlements: [],
    note: "Counts completed production checks only.",
    ...over,
  };
}

describe("VerificationSpendPage plan card", () => {
  it("shows spend, credit left and checks left for the company's plan", () => {
    answers.plan = view();
    render(<VerificationSpendPage />);
    expect(screen.getByText("Essentials plan")).toBeTruthy();
    expect(screen.getByText("Spent this month")).toBeTruthy();
    expect(screen.getByText("Credit left")).toBeTruthy();
    expect(screen.getByText("Checks left in your credit")).toBeTruthy();
    expect(screen.getByText("31")).toBeTruthy();
    expect(screen.getByText("Within your monthly credit")).toBeTruthy();
    expect(screen.getByRole("meter", { name: "Credit used" })).toBeTruthy();
    expect(screen.getByText(/20 days left/)).toBeTruthy();
  });

  it("warns, and says nothing is blocked, when the checks are beyond the credit", () => {
    answers.plan = view({ checks_used: 60 }, { spent: "57.00", credit_used: "49.00", credit_remaining: "0.00", checks_remaining: 0, checks_beyond_credit: 9, amount_beyond_credit: "8.00" });
    render(<VerificationSpendPage />);
    expect(screen.getByText("You are beyond your monthly credit")).toBeTruthy();
    expect(screen.getByText(/Nothing is blocked/, { selector: "div, p" })).toBeTruthy();
  });

  it("offers a plan instead of invented numbers when the company has none", () => {
    answers.plan = view({ plan: null, standing: null, checks_used: 3 });
    render(<VerificationSpendPage />);
    expect(screen.getByText("You are not on a verification plan yet")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Choose a plan" }).getAttribute("href")).toBe("/verify-api");
    expect(screen.queryByText("Credit left")).toBeNull();
  });
});
