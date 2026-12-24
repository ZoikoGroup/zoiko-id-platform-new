import { describe, expect, it } from "vitest";

import { estimateBody, usageSkus, whole } from "./sku-estimator-logic";
import type { SkuPriceList } from "./sku-prices";

const sku = (s: string, minimum_model: "FLOOR" | "PLATFORM_FEE" | null = null) => ({ sku: s, family: "X", label: s, covers: "", currency: "USD", charge_unit: "unit", included_units: 0, unit_amount: "1", minimum_amount: null, minimum_model });
const list: SkuPriceList = { market: "US", currency: "USD", rate_card: { version: 1, effective_from: null }, note: "", skus: [sku("IDV-STD"), sku("API-DEC"), sku("PLAN-ESS", "FLOOR"), sku("INFRA-START", "PLATFORM_FEE")] };

describe("sku estimator", () => {
  it("offers a volume box only for per-unit SKUs, and not the decision SKUs once an infrastructure option is chosen", () => {
    expect(usageSkus(list, "").map((s) => s.sku)).toEqual(["IDV-STD", "API-DEC"]);
    expect(usageSkus(list, "INFRA-START").map((s) => s.sku)).toEqual(["IDV-STD"]);
  });

  it("reads whole numbers only", () => {
    expect([whole(""), whole(" 12 "), whole("1000000000")]).toEqual([0, 12, 1_000_000_000]);
    expect([whole("1.5"), whole("-1"), whole("abc"), whole("1000000001")]).toEqual([null, null, null, null]);
  });

  it("sends only what was entered and never counts decisions twice", () => {
    const base = { plan: "ESSENTIALS", infrastructure: "", decisions: "", quantities: { "IDV-STD": "10", "API-DEC": "", "DOC-X": "0" } } as const;
    expect(estimateBody("US", base)).toEqual({ body: { market: "US", volumes: { "IDV-STD": 10 }, plan: "ESSENTIALS" } });
    const infra = estimateBody("US", { ...base, plan: "", infrastructure: "INFRA-START", decisions: "12000", quantities: { "IDV-STD": "10", "API-DEC": "5" } });
    expect(infra).toEqual({ body: { market: "US", volumes: { "IDV-STD": 10 }, infrastructure: "INFRA-START", decisions: 12000 } });
    expect(estimateBody("US", { ...base, quantities: { "IDV-STD": "x" } })).toEqual({ problem: "Enter a whole number for IDV-STD." });
    expect(estimateBody("US", { ...base, decisions: "1.5" })).toEqual({ problem: "Enter a whole number of decisions." });
  });
});
