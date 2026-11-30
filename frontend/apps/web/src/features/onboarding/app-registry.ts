/** Pure readings of the application registry and OAuth clients for the Applications & OAuth Clients page.
 * Everything here is derived from what the cell returned (`/v1/integration/applications`, `/v1/integration/oauth-clients`);
 * nothing is invented, so an empty company shows empty numbers. */
import type { AppEnvironment, AppProtocol, AppStatus, IntegrationApplication, OAuthClientRecord } from "@zoiko/api-client";

export const ENV_LABEL: Record<AppEnvironment, string> = { PROD: "Production", STAGE: "Staging", TEST: "Test", DEV: "Development" };

export const STATUS_LABEL: Record<AppStatus, string> = {
  DRAFT: "Draft",
  TESTING: "Testing",
  ACTIVE: "Active",
  SUSPENDED: "Suspended",
  RETIRED: "Retired",
};

/** What kind of application the protocols make it, in the design's words ("Access decision / Verification"). */
export function appKind(protocols: AppProtocol[]): string {
  const kinds: string[] = [];
  if (protocols.includes("AUTHZEN")) kinds.push("Access decision");
  if (protocols.includes("OIDC") || protocols.includes("SAML")) kinds.push("Sign-in");
  if (protocols.includes("API") || protocols.includes("WEBHOOK")) kinds.push("Verification");
  if (protocols.includes("SCIM")) kinds.push("Provisioning");
  if (protocols.includes("MCP")) kinds.push("Agent tools");
  return kinds.length ? kinds.join(" / ") : "Other";
}

/** The readable name a client id was made from (`acme-web-3f9a21c4` → "Acme Web"); the console's own client says so. */
export function clientName(c: Pick<OAuthClientRecord, "client_id" | "first_party">): string {
  if (c.first_party) return "Zoiko iD Console";
  const slug = c.client_id.replace(/-[0-9a-f]{8}$/i, "");
  const words = slug.split("-").filter(Boolean);
  if (!words.length) return c.client_id;
  return words.map((w) => w[0]!.toUpperCase() + w.slice(1)).join(" ");
}

/** Machine clients act as a service principal; the rest are people's sign-in clients. */
export function isMachine(c: OAuthClientRecord): boolean {
  return Boolean(c.service_principal_id) || (c.grant_types ?? []).includes("client_credentials");
}

export function clientKind(c: OAuthClientRecord): "Public" | "Server" {
  return c.client_type === "PUBLIC" ? "Public" : "Server";
}

/** Where a client runs, shown under its name ("(Server)", "(Browser/Mobile)"). */
export function clientRuns(c: OAuthClientRecord): string {
  return c.client_type === "PUBLIC" ? "Browser/Mobile" : "Server";
}

const GRANT_LABEL: Record<string, string> = {
  authorization_code: "Authorization Code",
  client_credentials: "Client Credentials",
  refresh_token: "Refresh Token",
  "urn:ietf:params:oauth:grant-type:token-exchange": "Token Exchange",
  "urn:ietf:params:oauth:grant-type:device_code": "Device Code",
  "urn:openid:params:grant-type:ciba": "CIBA",
};

/** The grants a client may use, in words. An older cell does not send `grant_types`: then the type decides, as the cell does. */
export function grantLabels(c: OAuthClientRecord): string[] {
  const grants = c.grant_types?.length ? c.grant_types : isMachine(c) ? ["client_credentials"] : ["authorization_code"];
  return grants
    .filter((g) => g !== "refresh_token" || grants.length === 1)
    .map((g) => {
      const label = GRANT_LABEL[g] ?? g.replace(/^urn:.*:/, "").replace(/_/g, " ");
      return g === "authorization_code" && c.client_type === "PUBLIC" ? `${label} (PKCE)` : label;
    });
}

/** A callback that points at the developer's own machine or plain http: fine for testing, worth a look in production. */
export function isLoopback(uri: string): boolean {
  try {
    const u = new URL(uri);
    return u.protocol === "http:" || ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
  } catch {
    return false;
  }
}

export type Check = {
  id: string;
  label: string;
  ok: boolean;
  /** Shown under a failing check. */
  detail?: string;
  /** Where the fix is: a page tab of this screen. */
  fix?: { label: string; tab: TabId };
};

export type TabId = "overview" | "applications" | "oauth" | "enforcement" | "scopes" | "credentials" | "test";

/** The configuration checks for one application, against the company's clients. */
export function appChecks(a: IntegrationApplication, clients: OAuthClientRecord[]): Check[] {
  const active = clients.filter((c) => c.status === "ACTIVE");
  const checks: Check[] = [{ id: "registered", label: "Application registered", ok: true }];
  if (a.protocols.includes("AUTHZEN")) {
    const pep = a.pep_client_id ? clients.find((c) => c.client_id === a.pep_client_id) : undefined;
    checks.push({
      id: "pep",
      label: "Enforcement point configured (AUTHZEN)",
      ok: Boolean(pep && pep.status === "ACTIVE"),
      detail: !a.pep_client_id
        ? "No enforcement point client is set for this application."
        : pep
          ? `The enforcement point client is ${pep.status.toLowerCase()}.`
          : "The enforcement point client is not one of this company's clients.",
      fix: { label: "Review", tab: "enforcement" },
    });
  }
  checks.push({
    id: "clients",
    label: `OAuth client(s) active (${active.length})`,
    ok: active.length > 0,
    detail: "Create an OAuth client so the application can sign in or ask for decisions.",
    fix: { label: "Create client", tab: "oauth" },
  });
  if (a.status !== "ACTIVE") {
    checks.push({
      id: "lifecycle",
      label: "Application active",
      ok: false,
      detail: `The application is ${STATUS_LABEL[a.status].toLowerCase()}. Move it to Active when testing is done.`,
      fix: { label: "Review", tab: "applications" },
    });
  }
  const loopback = [...a.redirect_uris, ...active.flatMap((c) => c.redirect_uris)].some(isLoopback);
  checks.push({
    id: "redirects",
    label: loopback ? "Redirect URI review required" : "Redirect URIs use https",
    ok: !loopback || a.environment !== "PROD",
    detail: "Verify localhost callback is appropriate for your environment.",
    fix: { label: "Review", tab: "oauth" },
  });
  return checks;
}

export type Finding = { id: string; title: string; detail: string; tab: TabId };

/** Security findings across the registry: what an administrator should look at, never a score of its own. */
export function securityFindings(apps: IntegrationApplication[], clients: OAuthClientRecord[]): Finding[] {
  const out: Finding[] = [];
  const prod = apps.some((a) => a.environment === "PROD" && a.status !== "RETIRED");
  for (const c of clients) {
    if (c.status !== "ACTIVE") continue;
    const loop = c.redirect_uris.filter(isLoopback);
    if (loop.length && prod)
      out.push({ id: `loop:${c.client_id}`, title: `${clientName(c)} uses a local callback`, detail: loop.join(", "), tab: "oauth" });
    if (c.client_type === "CONFIDENTIAL" && c.token_auth_method === "private_key_jwt" && c.key_ids.length === 0)
      out.push({ id: `keys:${c.client_id}`, title: `${clientName(c)} has no public key`, detail: "It cannot prove itself to Zoiko iD.", tab: "credentials" });
  }
  for (const a of apps) {
    if (a.status === "RETIRED") continue;
    if (a.credential_profile === "secret_exception")
      out.push({ id: `secret:${a.application_id}`, title: `${a.name} uses a shared secret`, detail: "A secret exception is in place.", tab: "credentials" });
    if (a.protocols.includes("AUTHZEN") && !a.pep_client_id)
      out.push({ id: `pep:${a.application_id}`, title: `${a.name} has no enforcement point`, detail: "AUTHZEN is declared without a client.", tab: "enforcement" });
  }
  return out;
}

/** Share of passing checks across every live application, or null when there is nothing to measure. */
export function configurationHealth(apps: IntegrationApplication[], clients: OAuthClientRecord[]): number | null {
  const live = apps.filter((a) => a.status !== "RETIRED");
  if (!live.length) return null;
  const all = live.flatMap((a) => appChecks(a, clients));
  return Math.round((all.filter((c) => c.ok).length / all.length) * 100);
}

/** Distinct enforcement points (PEP clients) of the applications still in use. */
export function enforcementPoints(apps: IntegrationApplication[]): string[] {
  return [...new Set(apps.filter((a) => a.status !== "RETIRED" && a.pep_client_id).map((a) => a.pep_client_id!))];
}

/** "Nov 26, 2026, 8:51 AM", or a dash when the cell did not say. */
export function when(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "—" : d.toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" });
}

/** The real id, shortened for a table cell; the full value is always one copy away. */
export function shortId(id: string): string {
  return id.length > 12 ? `${id.slice(0, 8)}…` : id;
}
