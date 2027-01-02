import { describe, expect, it } from "vitest";

import { continueTo, ERROR_CODES, ERROR_TEXT, errorCode, supportRef } from "./logic";

describe("SSO error page rules", () => {
  it("has a fixed message for every code", () => {
    for (const c of ERROR_CODES) expect(ERROR_TEXT[c].title.length).toBeGreaterThan(0);
  });
  it("treats an unknown or missing code as temporarily_unavailable", () => {
    expect(errorCode("something_else")).toBe("temporarily_unavailable");
    expect(errorCode(undefined)).toBe("temporarily_unavailable");
    expect(errorCode("<script>")).toBe("temporarily_unavailable");
    expect(errorCode("access_denied")).toBe("access_denied");
  });
  it("shows a reference only when it looks like one", () => {
    expect(supportRef("ZID-A7C2F")).toBe("ZID-A7C2F");
    expect(supportRef("<b>x</b>")).toBeNull();
    expect(supportRef("a".repeat(41))).toBeNull();
    expect(supportRef(undefined)).toBeNull();
  });
});

describe("SSO start page continue address", () => {
  it("goes through sign-in with the resume path encoded", () => {
    const p = "/oauth2/authorize?client_id=a&sso_txn=r1";
    expect(continueTo(p)).toBe(`/sign-in?returnTo=${encodeURIComponent(p)}`);
  });
  it("refuses anything that is not the authorize path", () => {
    expect(continueTo("https://evil.example/x")).toBeNull();
    expect(continueTo("//evil.example/oauth2/authorize?x=1")).toBeNull();
    expect(continueTo("/account")).toBeNull();
    expect(continueTo("/oauth2/authorize?x=\\evil")).toBeNull();
  });
});
