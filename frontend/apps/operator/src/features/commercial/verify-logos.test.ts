import { describe, expect, it } from "vitest";

import { canReject } from "./verify-logos-logic";

describe("rejecting a logo", () => {
  it("needs a reason the company can read", () => {
    expect(canReject("")).toBe(false);
    expect(canReject("  ab ")).toBe(false);
    expect(canReject("Too blurry to read")).toBe(true);
  });
});
