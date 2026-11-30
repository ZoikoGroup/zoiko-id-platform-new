import { describe, expect, it } from "vitest";

import { endedMonths, failureText, runHeadline, statusLabel } from "./verify-settlement-logic";

describe("which months can be settled", () => {
  it("lists the months that have ended, newest first, and never the current one", () => {
    expect(endedMonths(new Date(Date.UTC(2026, 11, 15)), 3)).toEqual(["2026-11", "2026-10", "2026-09"]);
  });
  it("crosses a year", () => {
    expect(endedMonths(new Date(Date.UTC(2027, 0, 2)), 3)).toEqual(["2026-12", "2026-11", "2026-10"]);
    expect(endedMonths(new Date(Date.UTC(2027, 1, 2)), 2)).toEqual(["2027-01", "2026-12"]);
  });
});

describe("how a settlement reads", () => {
  it("names each outcome", () => {
    expect(statusLabel({ status: "PAID", amount_due: "10.00" }).label).toBe("Charged");
    expect(statusLabel({ status: "NOTHING_DUE", amount_due: "0.00" }).label).toBe("Nothing to charge");
    expect(statusLabel({ status: "FAILED", amount_due: "5.00" }).tone).toBe("danger");
    expect(statusLabel({ status: "PAID", amount_due: "10.00", skipped: true }).label).toBe("Already settled");
  });
  it("explains a failure and shows an unknown code as itself", () => {
    expect(failureText("NO_PAYMENT_CUSTOMER")).toMatch(/no saved payment method/);
    expect(failureText("CARD_DECLINED")).toMatch(/declined/);
    expect(failureText("SOMETHING_NEW")).toBe("SOMETHING_NEW");
    expect(failureText(null)).toBe("");
  });
  it("summarises a run", () => {
    expect(runHeadline({ companies: 0, charged: 0, failed: 0, nothing_due: 0, already_settled: 0 })).toMatch(/No company/);
    expect(runHeadline({ companies: 4, charged: 2, failed: 1, nothing_due: 1, already_settled: 0 })).toBe("4 companies: 2 charged, 1 with nothing to charge, 1 failed.");
    expect(runHeadline({ companies: 1, charged: 0, failed: 0, nothing_due: 0, already_settled: 1 })).toBe("1 company: 0 charged, 0 with nothing to charge, 1 already settled.");
  });
});
