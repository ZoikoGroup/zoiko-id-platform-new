import { describe, expect, it } from "vitest";

import { signInExtras } from "./oauth-clients";

describe("signInExtras", () => {
  it("sends nothing when nothing was filled in", () => {
    expect(signInExtras(["openid"], "", "")).toEqual({});
  });
  it("sends the after-sign-out addresses one per line, without blanks", () => {
    expect(signInExtras(["openid"], " https://a.test/bye \n\nhttps://b.test/bye\n", "")).toEqual({
      post_logout_redirect_uris: ["https://a.test/bye", "https://b.test/bye"],
    });
  });
  it("sends the email reason only when the app asks for email", () => {
    expect(signInExtras(["openid", "email"], "", " Send payslips ")).toEqual({ claim_purposes: { email: "Send payslips" } });
    expect(signInExtras(["openid"], "", "Send payslips")).toEqual({});
  });
});
