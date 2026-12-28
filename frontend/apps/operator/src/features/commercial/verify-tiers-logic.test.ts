import { describe, expect, it } from "vitest";

import { monthTotal, previewSentence, tierChanged, tierProblem } from "./verify-tiers-logic";

describe("the tier price form", () => {
  it("accepts the pricing page's prices", () => {
    expect(tierProblem({ charge: "0.95", minimum: "49" })).toBeNull();
    expect(tierProblem({ charge: "1.29", minimum: "149.00" })).toBeNull();
  });
  it("refuses what is not a price", () => {
    for (const d of [
      { charge: "", minimum: "49" },
      { charge: "abc", minimum: "49" },
      { charge: "0", minimum: "49" },
      { charge: "-1", minimum: "49" },
      { charge: "1.0000001", minimum: "49" },
      { charge: "100001", minimum: "49" },
      { charge: "1", minimum: "" },
      { charge: "1", minimum: "1.005" },
      { charge: "1", minimum: "-5" },
    ]) {
      expect(tierProblem(d), JSON.stringify(d)).not.toBeNull();
    }
  });
  it("sees a change only when a number differs", () => {
    const now = { charge: "1.290000", minimum_monthly: "149.00" };
    expect(tierChanged({ charge: "1.29", minimum: "149" }, now)).toBe(false);
    expect(tierChanged({ charge: "1.30", minimum: "149" }, now)).toBe(true);
    expect(tierChanged({ charge: "1.29", minimum: "150" }, now)).toBe(true);
  });
  it("charges the greater of usage and the minimum, as the pricing page does", () => {
    expect(monthTotal("1.29", "149", 600)).toEqual({ total: "774.00", minimumApplied: false });
    expect(monthTotal("1.29", "149", 10)).toEqual({ total: "149.00", minimumApplied: true });
  });
  it("shows what a price means, and nothing for a wrong one", () => {
    expect(previewSentence({ charge: "1.29", minimum: "149" }, "USD")).toBe("A company doing 600 checks a month would pay USD 774.00.");
    expect(previewSentence({ charge: "x", minimum: "149" }, "USD")).toBeNull();
  });
});
