import { describe, expect, it } from "vitest";

import { emailProblem, passwordProblem } from "./profile";

describe("operator profile: password", () => {
  it("accepts a long, different, matching password", () => {
    expect(passwordProblem("old-password-123", "a-new-password-456", "a-new-password-456")).toBeNull();
  });
  it("refuses a short one, an unchanged one and a mismatch", () => {
    expect(passwordProblem("old", "short", "short")).toMatch(/at least 12/);
    expect(passwordProblem("same-password-123", "same-password-123", "same-password-123")).toMatch(/different/);
    expect(passwordProblem("old-password-123", "a-new-password-456", "a-new-password-457")).toMatch(/not the same/);
  });
  it("refuses one over 128 characters", () => {
    expect(passwordProblem("old", "x".repeat(129), "x".repeat(129))).toMatch(/at most 128/);
  });
});

describe("operator profile: email", () => {
  it("accepts a plain address that is not the current one", () => {
    expect(emailProblem("a@zoiko.com", "b@zoiko.com")).toBeNull();
  });
  it("refuses a malformed address and the current one, ignoring case", () => {
    expect(emailProblem("a@zoiko.com", "nobody")).toMatch(/plain email/);
    expect(emailProblem("a@zoiko.com", " A@Zoiko.com ")).toMatch(/already/);
  });
});
