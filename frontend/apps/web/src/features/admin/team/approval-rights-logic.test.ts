import { describe as suite, expect, it } from "vitest";

import { describe, problem, stateOf, type Draft } from "./approval-rights-logic";

const ok: Draft = { person: "p1", kinds: ["BILLS"], amount: "500", currency: "usd", days: "90" };

suite("the approval rights form", () => {
  it("accepts a person, a kind, a limit, a currency and a term", () => {
    expect(problem(ok, 365)).toBeNull();
  });
  it("says what is missing, one thing at a time", () => {
    expect(problem({ ...ok, person: "" }, 365)).toMatch(/person/i);
    expect(problem({ ...ok, kinds: [] }, 365)).toMatch(/approve/i);
    expect(problem({ ...ok, amount: "" }, 365)).toMatch(/limit/i);
    expect(problem({ ...ok, amount: "0" }, 365)).toMatch(/limit/i);
    expect(problem({ ...ok, amount: "-3" }, 365)).toMatch(/limit/i);
    expect(problem({ ...ok, amount: "lots" }, 365)).toMatch(/limit/i);
    expect(problem({ ...ok, currency: "US" }, 365)).toMatch(/currency/i);
    expect(problem({ ...ok, days: "0" }, 365)).toMatch(/days/i);
    expect(problem({ ...ok, days: "400" }, 365)).toMatch(/days/i);
    expect(problem({ ...ok, days: "2.5" }, 365)).toMatch(/days/i);
  });
});

suite("describing a right", () => {
  it("lists the kinds in a fixed order with the limit", () => {
    expect(describe({ kinds: ["PAYMENTS", "BILLS"], limit: { amount: "500", currency: "EUR" } })).toBe("Supplier bills and payment batches, up to 500.00 EUR");
    expect(describe({ kinds: ["BILLS", "PURCHASES", "PAYMENTS"], limit: { amount: "1000.5", currency: "USD" } })).toBe("Supplier bills, purchase orders and payment batches, up to 1000.50 USD");
    expect(describe({ kinds: ["BILLS"], limit: null })).toBe("Supplier bills");
  });
});

suite("when a right is in force", () => {
  const now = Date.parse("2026-12-15T00:00:00Z");
  it("is active, ending soon within a week, or ended", () => {
    expect(stateOf({ status: "ACTIVE", valid_to: "2027-03-01T00:00:00Z" }, now)).toBe("ACTIVE");
    expect(stateOf({ status: "ACTIVE", valid_to: "2026-12-18T00:00:00Z" }, now)).toBe("ENDING_SOON");
    expect(stateOf({ status: "ACTIVE", valid_to: "2026-12-14T00:00:00Z" }, now)).toBe("ENDED");
    expect(stateOf({ status: "REVOKED", valid_to: "2027-03-01T00:00:00Z" }, now)).toBe("ENDED");
    expect(stateOf({ status: "ACTIVE", valid_to: null }, now)).toBe("ACTIVE");
  });
});
