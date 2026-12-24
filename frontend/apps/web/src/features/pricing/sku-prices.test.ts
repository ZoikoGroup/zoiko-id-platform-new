import { describe, expect, it } from "vitest";

import { skuCharge } from "./sku-prices";

const base = { sku: "IDV-STD", family: "IDV", label: "Standard", covers: "", currency: "USD", charge_unit: "completed case", included_units: 0, unit_amount: "0.950000", minimum_amount: null, minimum_model: null } as const;

describe("skuCharge", () => {
  it("words a rate, a spend floor and a platform fee", () => {
    expect(skuCharge(base)).toBe("$0.95 per completed case");
    expect(skuCharge({ ...base, unit_amount: "0.000000", minimum_amount: "49.000000", minimum_model: "FLOOR" })).toBe("$49.00 minimum spend a month");
    expect(skuCharge({ ...base, included_units: 10000, unit_amount: "0.030000", minimum_amount: "299.000000", minimum_model: "PLATFORM_FEE" })).toBe("$299.00 a month with 10,000 included, then $0.03 each");
  });
});
