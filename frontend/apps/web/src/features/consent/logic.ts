import type { ConsentClaim } from "@zoiko/api-client";

/** The claims to send with "Allow": every one the person has not unticked. A required claim can't be unticked. */
export function claimsToSend(claims: ConsentClaim[], declined: string[]): string[] {
  return claims.filter((c) => c.required || !declined.includes(c.name)).map((c) => c.name);
}

/** Scopes that are shown as a claim line are not repeated in the permission list. */
export function otherScopes(scopes: string[], claims: ConsentClaim[]): string[] {
  const shown = new Set(claims.map((c) => c.name));
  return scopes.filter((s) => !shown.has(s));
}

export const CLAIM_LABEL: Record<string, string> = { email: "Your email address" };
export function claimLabel(name: string): string {
  return CLAIM_LABEL[name] ?? name;
}
