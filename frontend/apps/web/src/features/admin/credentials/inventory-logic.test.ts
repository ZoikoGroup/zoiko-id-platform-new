import { describe, expect, it } from "vitest";

import { issuerText, pageSummary, reasonText, shortDate, statusActions, utcClock } from "./inventory-logic";

describe("inventory logic", () => {
  it("says Source unresolved when the issuer does not resolve", () => {
    expect(issuerText({ issuer_label: null })).toBe("Source unresolved");
    expect(issuerText({ issuer_label: "issuer.example.test" })).toBe("issuer.example.test");
  });

  it("formats dates in UTC without a year", () => {
    expect(shortDate("2026-12-20T23:59:00+00:00")).toBe("20 Dec");
    expect(shortDate(null)).toBeNull();
    expect(shortDate("not a date")).toBeNull();
    expect(utcClock("2026-12-02T14:30:00+00:00")).toBe("14:30 UTC");
  });

  it("offers only the changes a status allows", () => {
    expect(statusActions({ status: "VALID" })).toEqual(["suspend", "revoke"]);
    expect(statusActions({ status: "SUSPENDED" })).toEqual(["reinstate", "revoke"]);
    expect(statusActions({ status: "REVOKED" })).toEqual([]);
    expect(statusActions({ status: "EXPIRED" })).toEqual([]);
  });

  it("describes the page and the reasons", () => {
    expect(pageSummary(0, 1, 25)).toBe("No matching credentials");
    expect(pageSummary(60, 3, 25)).toBe("51–60 of 60 credentials");
    expect(reasonText("SOURCE_UNRESOLVED")).toMatch(/does not resolve/);
    expect(reasonText("SOMETHING_NEW")).toBe("something new");
  });
});
