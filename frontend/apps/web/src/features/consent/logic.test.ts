import { describe, expect, it } from "vitest";

import { claimsToSend, otherScopes } from "./logic";

const email = { name: "email", required: false, purpose: "Send payslips" };
const sub = { name: "id", required: true, purpose: null };

describe("consent claim choices", () => {
  it("sends every claim that was not unticked", () => {
    expect(claimsToSend([email], [])).toEqual(["email"]);
    expect(claimsToSend([email], ["email"])).toEqual([]);
  });
  it("never lets a required claim be dropped", () => {
    expect(claimsToSend([sub, email], ["id", "email"])).toEqual(["id"]);
  });
  it("does not repeat a claim in the permission list", () => {
    expect(otherScopes(["openid", "email"], [email])).toEqual(["openid"]);
    expect(otherScopes(["openid"], [])).toEqual(["openid"]);
  });
});
