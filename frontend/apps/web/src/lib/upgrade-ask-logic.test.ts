import { describe, expect, it } from "vitest";

import { askNote, isUpgradeCode, nextPlan } from "./upgrade-ask-logic";

const plans = [{ plan: "DEVELOPER" }, { plan: "LAUNCH" }, { plan: "BUSINESS" }, { plan: "ENTERPRISE" }];

describe("upgrade ask", () => {
  it("recognises the refusals that mean the plan is too small", () => {
    expect(["ENTITLEMENT_REQUIRED", "PLAN_LIMIT", "USAGE_LIMIT", "QUOTA_EXHAUSTED"].every(isUpgradeCode)).toBe(true);
    expect(["VALIDATION_FAILED", "ENTITLEMENT_HOLD", "APPROVAL_REQUIRED"].some(isUpgradeCode)).toBe(false);
  });

  it("asks for the next plan up, and for nothing from the top or an unknown plan", () => {
    expect(nextPlan(plans, "DEVELOPER")?.plan).toBe("LAUNCH");
    expect(nextPlan(plans, "LAUNCH")?.plan).toBe("BUSINESS");
    expect(nextPlan(plans, "BUSINESS")?.plan).toBe("ENTERPRISE");
    expect(nextPlan(plans, "ENTERPRISE")).toBeNull();
    expect(nextPlan(plans, "SCALE")).toBeNull(); // taken off sale: a company still on it is not offered a guess
    expect(nextPlan(plans, undefined)).toBeNull();
  });

  it("writes a note the team can read, within the cell's length limit", () => {
    expect(askNote("Your plan does not include this.", "")).toBe("Asked for an upgrade because: Your plan does not include this.");
    expect(askNote("", "We need SSO")).toBe("Asked for an upgrade.\nWe need SSO");
    expect(askNote("x".repeat(2000), "").length).toBe(1000);
  });
});
