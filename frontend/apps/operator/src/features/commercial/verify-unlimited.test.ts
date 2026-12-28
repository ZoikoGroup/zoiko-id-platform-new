import type { VerifyUnlimitedCompany } from "@zoiko/api-client";
import { describe, expect, it } from "vitest";

import { grantProblem, matching } from "./verify-unlimited-logic";

describe("giving unlimited access", () => {
  it("needs only a reason: there is no end date and no limit", () => {
    expect(grantProblem("short")).toContain("10 characters");
    expect(grantProblem("an internal project")).toBeNull();
  });
  it("finds a company by name or number", () => {
    const rows = [{ tenant_id: "abc123", company: "Zoiko Rooms" }, { tenant_id: "def456", company: "Acme" }] as VerifyUnlimitedCompany[];
    expect(matching(rows, "rooms").map((r) => r.company)).toEqual(["Zoiko Rooms"]);
    expect(matching(rows, "def").map((r) => r.company)).toEqual(["Acme"]);
    expect(matching(rows, "")).toHaveLength(2);
  });
});
