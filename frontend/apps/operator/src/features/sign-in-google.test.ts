import { describe, expect, it } from "vitest";

import { googleFailure } from "./sign-in";

describe("operator sign-in with Google: what the page says when it did not work", () => {
  it("says nothing unless Google failed", () => {
    expect(googleFailure(undefined, undefined)).toBeNull();
    expect(googleFailure("ok", undefined)).toBeNull();
  });
  it("names the reason the cell gave", () => {
    expect(googleFailure("failed", "not_operator")).toMatch(/not an operator/);
    expect(googleFailure("failed", "denied")).toMatch(/cancelled/);
    expect(googleFailure("failed", "expired")).toMatch(/Try again/);
  });
  it("falls back to a general message for a reason it does not know", () => {
    expect(googleFailure("failed", "something-else")).toMatch(/could not confirm/);
    expect(googleFailure("failed", undefined)).toMatch(/could not confirm/);
  });
});
