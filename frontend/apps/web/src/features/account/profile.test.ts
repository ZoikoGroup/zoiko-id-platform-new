import { describe, expect, it } from "vitest";

import { passwordProblem } from "./profile";

describe("a new password", () => {
  it("must be long enough, and the same twice", () => {
    expect(passwordProblem("short", "short")).toMatch(/at least 12/);
    expect(passwordProblem("a long enough password", "a different password!")).toMatch(/not the same/);
    expect(passwordProblem("a long enough password", "a long enough password")).toBeNull();
  });

  it("has an upper limit so a huge value is never sent", () => {
    const huge = "x".repeat(129);
    expect(passwordProblem(huge, huge)).toMatch(/at most 128/);
  });
});
