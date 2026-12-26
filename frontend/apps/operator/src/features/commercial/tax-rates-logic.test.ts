import { describe, expect, it } from "vitest";

import { countryName, MARKETS, rowReady, SUGGESTIONS } from "./tax-rates-logic";

describe("the suggested tax rates", () => {
  it("cover every price market, each country once", () => {
    expect([...new Set(SUGGESTIONS.map((s) => s.market))].sort()).toEqual([...MARKETS].sort());
    expect(new Set(SUGGESTIONS.map((s) => s.country)).size).toBe(SUGGESTIONS.length);
    expect(SUGGESTIONS.filter((s) => s.market === "EU")).toHaveLength(27);
  });

  it("can be saved as they are, except where no single rate exists", () => {
    expect(SUGGESTIONS.filter((s) => !rowReady(s)).map((s) => s.country)).toEqual(["US"]);
    expect(countryName("GB")).toBe("United Kingdom");
  });

  it("refuses a rate that is not one", () => {
    for (const percent of ["", "100", "-1", "5.0001", "abc"]) expect(rowReady({ taxName: "VAT", percent })).toBe(false);
    expect(rowReady({ taxName: " ", percent: "5" })).toBe(false);
  });
});
