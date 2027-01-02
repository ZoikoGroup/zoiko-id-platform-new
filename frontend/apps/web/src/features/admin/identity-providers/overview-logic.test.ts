import type { FederationIntegration, OAuthClientRecord } from "@zoiko/api-client";
import { describe, expect, it } from "vitest";

import { isSignInApp, summarize } from "./overview-logic";

const client = (o: Partial<OAuthClientRecord>): OAuthClientRecord =>
  ({ client_id: "c", client_type: "PUBLIC", redirect_uris: ["http://127.0.0.1:4001/callback"], scopes: ["openid"], grant_types: ["authorization_code"], token_auth_method: "none", key_ids: [], status: "ACTIVE", first_party: false, ...o }) as OAuthClientRecord;
const idp = (o: Partial<FederationIntegration>): FederationIntegration => ({ status: "ACTIVE", protocol: "OIDC", ...o }) as FederationIntegration;

describe("SSO overview counts", () => {
  it("does not count Zoiko's own consoles or machine clients as apps", () => {
    expect(isSignInApp(client({ first_party: true }))).toBe(false);
    expect(isSignInApp(client({ grant_types: ["client_credentials"], redirect_uris: [] }))).toBe(false);
    expect(isSignInApp(client({}))).toBe(true);
  });
  it("counts company logins and apps separately", () => {
    const s = summarize(
      [idp({}), idp({ protocol: "SAML" }), idp({ status: "DISABLED" as never })],
      [client({}), client({ client_type: "CONFIDENTIAL" as never }), client({ status: "SUSPENDED" }), client({ first_party: true })],
    );
    expect(s.signIn).toEqual({ total: 3, active: 2, oidc: 2, saml: 1 });
    expect(s.apps).toEqual({ total: 3, active: 2, browserOrMobile: 2, server: 1 });
  });
  it("handles an empty workspace", () => {
    const s = summarize([], []);
    expect(s.signIn.total + s.apps.total).toBe(0);
  });
});
