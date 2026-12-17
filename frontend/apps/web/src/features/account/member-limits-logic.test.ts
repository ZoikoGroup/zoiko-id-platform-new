import { describe, expect, it } from "vitest";

import { actionWords, money, usedPercent } from "./member-limits-logic";

describe("a member's limits in plain words", () => {
  it("names what a limit covers, and spells out an action it has no wording for", () => {
    expect(actionWords(["invoice.approve", "payment.release", "purchase.create"])).toEqual(["Approve supplier bills", "Release payment batches", "Raise purchase requests"]);
    expect(actionWords(["report.export_all"])).toEqual(["Report export all"]);
  });

  it("writes money with the currency, a thousands comma and two decimals", () => {
    expect(money("8000.000000000", "USD")).toBe("USD 8,000.00");
    expect(money(7980, "usd")).toBe("USD 7,980.00");
    expect(money("20.000000000")).toBe("20.00");
    expect(money(null, "USD")).toBe("—");
    expect(money("n/a", "USD")).toBe("n/a");
  });

  it("keeps the used share between nothing and all of it", () => {
    expect(usedPercent(20, 8000)).toBe(0);
    expect(usedPercent(4000, 8000)).toBe(50);
    expect(usedPercent(9000, 8000)).toBe(100);
    expect(usedPercent(5, 0)).toBe(0);
  });
});
