import { describe, expect, it } from "vitest";

import { FINDING_TEXT } from "../governance/daara-logic";
import { RULE_TEXT, unreadText } from "./logic";

describe("daara-rules/3 names", () => {
  it("names every rule from R-01 to R-14", () => {
    for (let n = 1; n <= 14; n++) expect(RULE_TEXT[`R-${String(n).padStart(2, "0")}`], `R-${n}`).toBeTruthy();
  });
  it("explains every finding the agent identity rules can raise", () => {
    for (const code of ["AGENT_SPONSOR_NOT_ACTIVE", "AGENT_IDENTITY_EXPIRED", "AGENT_IDENTITY_EXPIRING_SOON", "AGENT_NOT_PROVEN", "SUSPENDED_AGENT_HOLDS_MANDATE"]) {
      expect(FINDING_TEXT[code], code).toBeTruthy();
    }
  });
  it("says in words why a run did not read everything, and shows an unknown reason as itself", () => {
    expect(unreadText("MORE_MANDATES_THAN_THE_LIMIT")).toMatch(/more live mandates/);
    expect(unreadText("MORE_AGENTS_THAN_THE_LIMIT")).toMatch(/more agent identities/);
    expect(unreadText("SOMETHING_NEW")).toBe("SOMETHING_NEW");
  });
});
