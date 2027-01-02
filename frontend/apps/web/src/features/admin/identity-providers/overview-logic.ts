import type { FederationIntegration, OAuthClientRecord } from "@zoiko/api-client";

export type SsoSummary = {
  /** Company logins people use to enter Zoiko iD (inbound). */
  signIn: { total: number; active: number; oidc: number; saml: number };
  /** Apps that let people sign in with Zoiko iD (outbound). Zoiko's own consoles and machine clients are not counted. */
  apps: { total: number; active: number; browserOrMobile: number; server: number };
};

/** An app that people sign in through: a client that is not Zoiko's own and uses the browser sign-in flow. */
export function isSignInApp(c: OAuthClientRecord): boolean {
  if (c.first_party) return false;
  return c.grant_types ? c.grant_types.includes("authorization_code") : c.redirect_uris.length > 0;
}

export function summarize(integrations: FederationIntegration[], clients: OAuthClientRecord[]): SsoSummary {
  const apps = clients.filter(isSignInApp);
  return {
    signIn: {
      total: integrations.length,
      active: integrations.filter((i) => i.status === "ACTIVE").length,
      oidc: integrations.filter((i) => i.protocol === "OIDC").length,
      saml: integrations.filter((i) => i.protocol === "SAML").length,
    },
    apps: {
      total: apps.length,
      active: apps.filter((a) => a.status === "ACTIVE").length,
      browserOrMobile: apps.filter((a) => a.client_type === "PUBLIC").length,
      server: apps.filter((a) => a.client_type !== "PUBLIC").length,
    },
  };
}
