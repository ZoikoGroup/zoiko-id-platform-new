import { describe, expect, it } from "vitest";

import { CLAIM_STATES, list, verdict, words } from "./logic";

describe("KYB+ logic", () => {
  it("keeps each claim family's own states, with no overall verified state", () => {
    expect(CLAIM_STATES.AUTHORITY).toContain("APPROVED_FOR_ACTION");
    expect(Object.values(CLAIM_STATES).flat()).not.toContain("VERIFIED");
  });

  it("splits typed lists and de-duplicates them", () => {
    expect(list("a, b  a,c")).toEqual(["a", "b", "c"]);
    expect(words("REGISTRY_MATCHED")).toBe("Registry matched");
  });

  it("never shows an unknown status as valid", () => {
    expect(verdict({ decision: "UNKNOWN_CURRENT_STATUS", reason: "STATUS_STALE" }).tone).toBe("info");
    expect(verdict({ decision: "NOT_AUTHORIZED", reason: "CREDENTIAL_REVOKED" }).title).toContain("Credential revoked");
  });
});
