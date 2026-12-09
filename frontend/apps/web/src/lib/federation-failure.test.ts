import { describe, expect, it } from "vitest";

import { federationFailureKey, isBrowserReturn } from "./federation-failure";

describe("company sign-in failures reach the sign-in page as messages", () => {
  it("maps the cell's codes to the page's keys", () => {
    expect(federationFailureKey("FEDERATION_ACCOUNT_NOT_LINKED")).toBe("account_not_linked");
    expect(federationFailureKey("FEDERATION_DENIED")).toBe("access_denied");
    expect(federationFailureKey("FEDERATION_STATE_INVALID")).toBe("login_expired");
    expect(federationFailureKey("FEDERATION_UNAVAILABLE")).toBe("temporarily_unavailable");
    expect(federationFailureKey("FEDERATION_LINK_CONFLICT")).toBe("account_conflict");
  });
  it("falls back to a general message for anything else, never a raw code", () => {
    expect(federationFailureKey("SOMETHING_NEW")).toBe("federation_failed");
    expect(federationFailureKey(undefined)).toBe("federation_failed");
  });
  it("only rewrites the browser's own return from the provider", () => {
    expect(isBrowserReturn(["callback"])).toBe(true);
    expect(isBrowserReturn(["saml", "acs"])).toBe(true);
    expect(isBrowserReturn(["saml", "acs", "ref1"])).toBe(true);
    expect(isBrowserReturn(["connections", "x", "link"])).toBe(false);
    expect(isBrowserReturn(["integrations"])).toBe(false);
  });
});
