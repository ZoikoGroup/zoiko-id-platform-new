/** A company sign-in that fails at the cell comes back to the browser as a JSON error. The person is better served by the sign-in page with a message they can act on,
 * so the web relay turns the cell's code into one of the page's error keys. The cell's own answer stays JSON for API callers. */
const KEYS: Record<string, string> = {
  FEDERATION_ACCOUNT_NOT_LINKED: "account_not_linked",
  FEDERATION_LINK_CONFLICT: "account_conflict",
  FEDERATION_DENIED: "access_denied",
  FEDERATION_STATE_INVALID: "login_expired",
  FEDERATION_CONFIG_CHANGED: "login_expired",
  FEDERATION_REAUTH_NOT_FRESH: "login_expired",
  FEDERATION_TOKEN_EXCHANGE_FAILED: "token_exchange_failed",
  FEDERATION_UNAVAILABLE: "temporarily_unavailable",
  FEDERATION_SECRET_UNAVAILABLE: "temporarily_unavailable",
  FEDERATION_ENDPOINT_BLOCKED: "temporarily_unavailable",
  DEPENDENCY_UNAVAILABLE: "temporarily_unavailable",
  FEDERATION_CONNECTION_NOT_FOUND: "unknown_connection",
};

export function federationFailureKey(code: string | undefined): string {
  return (code && KEYS[code]) || "federation_failed";
}

/** The relayed paths that are the browser's own return from the provider (OIDC callback, SAML assertion consumer). */
export function isBrowserReturn(path: string[]): boolean {
  const p = path.join("/");
  return p === "callback" || p === "saml/acs" || p.startsWith("saml/acs/");
}
