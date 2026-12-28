import { describe, expect, it } from "vitest";

import { breakEvenChecks, buyNotice, detailsProblem, moneyText, planState, sampleMonth } from "./verify-plan-logic";

const ESSENTIALS = { tier: "essentials", name: "Essentials", currency: "USD", charge: "0.95", minimum_monthly: "49.00", tax_amount: null, tax_label: null, total: null };
const BUSINESS = { tier: "business", name: "Business", currency: "USD", charge: "1.29", minimum_monthly: "149.00", tax_amount: null, tax_label: null, total: null };
const ADVANCED = { tier: "advanced", name: "Advanced", currency: "USD", charge: "1.79", minimum_monthly: "299.00", tax_amount: null, tax_label: null, total: null };
const active = (p: typeof BUSINESS) => ({ ...p, subscription_id: "s1", status: "ACTIVE", activated_at: "2026-11-30T00:00:00Z" });

describe("where a plan stands against the one a company has", () => {
  it("offers every plan when there is none yet", () => {
    for (const p of [ESSENTIALS, BUSINESS, ADVANCED]) expect(planState(p, null)).toBe("choose");
  });
  it("marks the plan it is on, a move up, and a move down", () => {
    const now = active(BUSINESS);
    expect(planState(BUSINESS, now)).toBe("current");
    expect(planState(ADVANCED, now)).toBe("bigger");
    expect(planState(ESSENTIALS, now)).toBe("smaller");
  });
});

describe("whether a plan can be bought here", () => {
  it("says why not, in words, and nothing when it can", () => {
    expect(buyNotice("current", true, true)).toBe("Your plan.");
    expect(buyNotice("smaller", true, true)).toMatch(/end of your billing period/);
    expect(buyNotice("choose", false, true)).toMatch(/not set up/);
    expect(buyNotice("choose", true, false)).toMatch(/owner or billing admin/);
    expect(buyNotice("choose", true, true)).toBeNull();
    expect(buyNotice("bigger", true, true)).toBeNull();
  });
});

describe("what a month costs", () => {
  it("is the greater of usage and the minimum, as the pricing page says", () => {
    expect(sampleMonth(BUSINESS, 600)).toEqual({ total: "774.00", minimumApplied: false });
    expect(sampleMonth(BUSINESS, 10)).toEqual({ total: "149.00", minimumApplied: true });
    expect(sampleMonth(ESSENTIALS, 0)).toEqual({ total: "49.00", minimumApplied: true });
  });
  it("finds where the price per check starts to matter", () => {
    expect(breakEvenChecks(BUSINESS)).toBe(116);
    expect(breakEvenChecks(ESSENTIALS)).toBe(52);
  });
  it("formats money", () => {
    expect(moneyText("149.00", "USD")).toBe("$149.00");
    expect(moneyText("0.95", "USD")).toBe("$0.95");
  });
});

describe("billing details", () => {
  it("needs a legal name and a two-letter country", () => {
    expect(detailsProblem("Acme Ltd", "GB")).toBeNull();
    expect(detailsProblem("", "GB")).not.toBeNull();
    expect(detailsProblem("Acme Ltd", "GBR")).not.toBeNull();
    expect(detailsProblem("Acme Ltd", "")).not.toBeNull();
  });
});
