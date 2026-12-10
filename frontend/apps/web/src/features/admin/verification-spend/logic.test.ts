import { describe, expect, it } from "vitest";

import type { VerifyPlanStanding } from "@zoiko/api-client";

import { daysLeftText, micros, minorOf, plainAmount, outcomeText, parseBudget, percentUsed, planMeter, problemText, standing } from "./logic";

describe("parseBudget", () => {
  it("accepts a plain decimal and an upper-cased currency", () => {
    expect(parseBudget(" 2500.50 ", "gbp")).toEqual({ ok: true, limit: "2500.50", currency: "GBP" });
    expect(parseBudget("0", "EUR")).toEqual({ ok: true, limit: "0", currency: "EUR" });
    expect(parseBudget("1.123456", "USD").ok).toBe(true);
  });
  it("refuses what the platform refuses", () => {
    for (const bad of ["", "-1", "1e3", "1,000", "abc", "1.1234567", "12345678901234", "1.", ".5", "+5"]) expect(parseBudget(bad, "GBP").ok, bad).toBe(false);
    for (const bad of ["", "GB", "GBPX", "12A", "£"]) expect(parseBudget("10", bad).ok, bad).toBe(false);
  });
});

describe("amounts", () => {
  it("compares exactly, with no floating point", () => {
    expect(micros("0.1") + micros("0.2")).toBe(micros("0.3"));
    expect(micros("12")).toBe(12_000_000n);
    expect(percentUsed("50", "200")).toBe(25);
    expect(percentUsed("0.000001", "1000000")).toBe(0);
    expect(percentUsed("300", "200")).toBe(100);
    expect(percentUsed("0", "0")).toBe(100); // a zero limit means none this month
  });
});

describe("standing", () => {
  it("says there is no limit when none is set", () => {
    expect(standing({ budget: null, month_start: "2026-11-01T00:00:00+00:00" }).title).toMatch(/No monthly limit/);
  });
  it("warns near the limit, blocks at it, and is calm below", () => {
    const base = { month_start: "x", budget: { monthly_limit: "100", currency: "GBP", version: 1 } };
    expect(standing({ ...base, spent: "10", remaining: "90", exceeded: false }).tone).toBe("ok");
    expect(standing({ ...base, spent: "85", remaining: "15", exceeded: false }).tone).toBe("warn");
    const hit = standing({ ...base, spent: "100", remaining: "0", exceeded: true });
    expect(hit.tone).toBe("danger");
    expect(hit.text).toMatch(/already started still finish/);
  });
  it("handles loading", () => {
    expect(standing(undefined).tone).toBe("neutral");
  });
});

describe("words", () => {
  it("explains refusals and shows an unknown code as itself", () => {
    expect(problemText("budget_invalid")).toMatch(/three-letter/);
    expect(problemText("SOMETHING_ELSE")).toBe("SOMETHING_ELSE");
  });
  it("writes outcomes in words", () => {
    expect(outcomeText("VERIFIED", null)).toBe("verified");
    expect(outcomeText("FAILED", "DOCUMENT_EXPIRED")).toBe("failed, document expired");
  });
});

function plan(over: Partial<NonNullable<VerifyPlanStanding["standing"]>>, checks = 0): VerifyPlanStanding {
  return {
    month: "2026-12",
    period_start: "2026-12-01",
    period_end: "2026-12-31",
    days_left: 20,
    plan: { subscription_id: "s", tier: "essentials", name: "Essentials", status: "ACTIVE", currency: "GBP", charge: "0.95", minimum_monthly: "49.00", activated_at: null },
    checks_used: checks,
    standing: {
      checks_used: checks,
      spent: "0.00",
      credit_total: "49.00",
      credit_used: "0.00",
      credit_remaining: "49.00",
      checks_included: 51,
      checks_remaining: 51,
      checks_beyond_credit: 0,
      amount_beyond_credit: "0.00",
      month_charge: "49.00",
      ...over,
    },
    settlements: [],
    note: "",
  };
}

describe("minorOf", () => {
  it("turns a decimal string into whole cents without a float", () => {
    expect(minorOf("49.00")).toBe(4900);
    expect(minorOf("0.95")).toBe(95);
    expect(minorOf("1234.565")).toBe(123457);
    expect(minorOf("0")).toBe(0);
  });
});

describe("plainAmount", () => {
  it("drops trailing zeros but keeps the cent", () => {
    expect(plainAmount("0.950000")).toBe("0.95");
    expect(plainAmount("5")).toBe("5.00");
    expect(plainAmount("49.00")).toBe("49.00");
    expect(plainAmount("0.333")).toBe("0.333");
  });
});

describe("planMeter", () => {
  it("says nothing without a plan", () => {
    expect(planMeter(undefined)).toBeNull();
    expect(planMeter({ ...plan({}), plan: null, standing: null })).toBeNull();
  });
  it("is calm while the credit lasts", () => {
    const m = planMeter(plan({ spent: "19.00", credit_used: "19.00", credit_remaining: "30.00", checks_remaining: 31 }, 20));
    expect(m).toMatchObject({ tone: "brand", pct: 38, title: "Within your monthly credit" });
    expect(m?.text).toContain("30.00 GBP");
  });
  it("warns from 80 percent", () => {
    expect(planMeter(plan({ credit_used: "40.00", credit_remaining: "9.00", checks_remaining: 9 }, 42))).toMatchObject({ tone: "warn", pct: 81, title: "Close to your monthly credit" });
  });
  it("is a warning, never an error, once the credit is used up or passed", () => {
    expect(planMeter(plan({ credit_used: "49.00", credit_remaining: "0.00", checks_remaining: 0 }, 51))).toMatchObject({ tone: "warn", pct: 100, title: "Your monthly credit is used up" });
    const over = planMeter(plan({ spent: "57.00", credit_used: "49.00", credit_remaining: "0.00", checks_remaining: 0, checks_beyond_credit: 9, amount_beyond_credit: "8.00" }, 60));
    expect(over).toMatchObject({ tone: "warn", pct: 100, title: "You are beyond your monthly credit" });
    expect(over?.text).toContain("Nothing is blocked");
  });
});

describe("daysLeftText", () => {
  it("reads naturally", () => {
    expect(daysLeftText(0)).toBe("ends today");
    expect(daysLeftText(1)).toBe("1 day left");
    expect(daysLeftText(20)).toBe("20 days left");
  });
});
