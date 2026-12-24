import type { RateCardLine, RateCatalogue } from "@zoiko/api-client";
import { describe, expect, it } from "vitest";

import { describeCharge, editableField, groupByFamily, lineBody, marketsOf, money, pickCard, validAmount } from "./rate-card-logic";

const base: RateCardLine = {
  family: "IDV", sku: "IDV-STD", country: "US", period: "MONTHLY", currency: "USD", charge_unit: "completed case", included_units: 0, unit_amount: "0.950000",
  minimum_amount: null, minimum_model: null, source_ref: "ZID-COM-PRC-001",
};
const floor: RateCardLine = { ...base, family: "PLAN", sku: "PLAN-ESS", charge_unit: "tenant per month", unit_amount: "0.000000", minimum_amount: "49.000000", minimum_model: "FLOOR" };
const infra: RateCardLine = { ...base, family: "API", sku: "INFRA-START", charge_unit: "tenant per month", included_units: 10000, unit_amount: "0.030000", minimum_amount: "299.000000", minimum_model: "PLATFORM_FEE" };
const uk: RateCardLine = { ...base, country: "UK", currency: "GBP", unit_amount: "0.760000" };
const familyLevel: RateCardLine = { ...base, sku: "", unit_amount: "2.000000" };
const catalogue: RateCatalogue = {
  version: "v1",
  markets: [{ market: "US", currency: "USD" }, { market: "UK", currency: "GBP" }, { market: "EU", currency: "EUR" }],
  skus: [{ sku: "IDV-STD", family: "IDV", label: "Standard IDV", unit: "completed case", charge_type: "M", covers: "Document + liveness", included_units: 0, overage_sku: null }],
};

describe("rate card logic", () => {
  it("lists the markets a card prices, in the directive's order, ignoring family-level lines", () => {
    expect(marketsOf([uk, base, familyLevel, { ...base, country: "ZZ", currency: "ZZZ" }], catalogue)).toEqual([
      { market: "US", currency: "USD" }, { market: "UK", currency: "GBP" }, { market: "ZZ", currency: "ZZZ" },
    ]);
    expect(marketsOf([familyLevel], catalogue)).toEqual([]);
  });

  it("groups one market's SKUs by family with the minimums last and the catalogue's names", () => {
    const groups = groupByFamily([floor, infra, base, uk], "US", catalogue);
    expect(groups.map((g) => g.family)).toEqual(["IDV", "API", "PLAN"]);
    expect(groups[0]?.name).toBe("Identity verification");
    expect(groups[0]?.rows[0]).toMatchObject({ label: "Standard IDV", covers: "Document + liveness" });
    expect(groups[1]?.rows[0]?.label).toBe("INFRA-START"); // not in the catalogue: shown by its code
    expect(groupByFamily([uk], "US", catalogue)).toEqual([]);
  });

  it("describes what each kind of line charges", () => {
    expect(describeCharge(base)).toBe("$0.95 per completed case");
    expect(describeCharge(floor)).toContain("$49.00 minimum spend a month");
    expect(describeCharge(infra)).toBe("$299.00 a month, 10,000 included, then $0.03 each");
    expect(money("0.030000", "USD")).toBe("$0.03");
  });

  it("edits the minimum for a minimum or a fee and the unit price for the rest", () => {
    expect([base, floor, infra].map(editableField)).toEqual(["unit_amount", "minimum_amount", "minimum_amount"]);
    expect(lineBody(base, { amount: "0.96" })).toMatchObject({ sku: "IDV-STD", unit_amount: "0.96", minimum_amount: null });
    expect(lineBody(floor, { amount: "59" })).toMatchObject({ minimum_amount: "59", unit_amount: "0.000000", minimum_model: "FLOOR" });
    expect(lineBody(infra, { amount: "349", overage: "0.04" })).toMatchObject({ minimum_amount: "349", unit_amount: "0.04", included_units: 10000 });
    expect(lineBody(infra, { amount: "349", overage: "nope" })).toMatchObject({ unit_amount: "0.030000" });
  });

  it("accepts only positive prices of up to six decimals", () => {
    expect(["0.95", "49", "1499.000001"].every(validAmount)).toBe(true);
    expect(["", "0", "-1", "1.1234567", "abc", "1,5"].some(validAmount)).toBe(false);
  });

  it("opens the live card first, then the newest draft", () => {
    const cards = [
      { card_id: "a", status: "SUPERSEDED", version: 1 },
      { card_id: "b", status: "ACTIVE", version: 2 },
      { card_id: "c", status: "DRAFT", version: 3 },
    ];
    expect(pickCard(cards)?.card_id).toBe("b");
    expect(pickCard(cards.filter((c) => c.status !== "ACTIVE"))?.card_id).toBe("c");
    expect(pickCard([])).toBeUndefined();
  });
});
