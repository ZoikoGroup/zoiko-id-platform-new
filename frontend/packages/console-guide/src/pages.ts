/** The console's pages, for "where do I..." answers. Paths mirror the navigation in apps/web `components/console-shell.tsx`; a test in
 * the web app keeps them in step. The guide only ever links to these fixed paths (never to anything a question or a server supplies). */

export interface GuidePage {
  id: string;
  label: string;
  href: string;
  group: "Workspace" | "Verify" | "Identity & Authority" | "Operations" | "Administration" | "My Account";
  /** Words a person might use for it. */
  keywords: string;
}

export const PAGES: readonly GuidePage[] = [
  { id: "overview", label: "Overview", href: "/overview", group: "Workspace", keywords: "overview dashboard home summary start" },
  { id: "alerts", label: "Alerts & Tasks", href: "/alerts", group: "Workspace", keywords: "alerts tasks notifications inbox to-do" },
  { id: "onboarding", label: "Onboarding", href: "/admin/onboarding", group: "Workspace", keywords: "onboarding setup get started checklist activation pilot plan" },
  { id: "organization", label: "Company Verification", href: "/admin/organization", group: "Verify", keywords: "company verification organization kyb legal entity registry" },
  { id: "domains", label: "Domains", href: "/admin/domains", group: "Identity & Authority", keywords: "domains domain dns ownership" },
  { id: "applications", label: "Applications & OAuth", href: "/admin/applications", group: "Identity & Authority", keywords: "applications apps clients oauth relying party" },
  { id: "integrations", label: "Integrations & Webhooks", href: "/admin/integrations", group: "Operations", keywords: "integrations connectors directory" },
  { id: "team", label: "Directory & Teams", href: "/admin/team", group: "Identity & Authority", keywords: "team members invite invitation invitations roles people users add remove" },
  { id: "setup", label: "Organization Setup", href: "/organizations/current/setup", group: "Workspace", keywords: "organization setup structure units" },
  { id: "approvals", label: "Approvals", href: "/organizations/current/approvals", group: "Workspace", keywords: "approvals approve requests pending vote role grant ownership transfer" },
  { id: "billing", label: "Billing & Plans", href: "/admin/billing", group: "Operations", keywords: "billing invoices payment plan subscription usage" },
  { id: "contacts", label: "Email Contacts", href: "/admin/contacts", group: "Operations", keywords: "email contacts notification addresses" },
  { id: "settings", label: "Organization Settings", href: "/admin/settings", group: "Administration", keywords: "company settings configuration preferences" },
  { id: "account", label: "My Account", href: "/account", group: "My Account", keywords: "my account profile name" },
  { id: "sessions", label: "Sessions", href: "/account/sessions", group: "My Account", keywords: "sessions devices signed in sign out" },
  { id: "passkeys", label: "Passkeys", href: "/account/passkeys", group: "My Account", keywords: "passkeys passkey authenticator security key sign in" },
  { id: "my-limits", label: "Limits & Permissions", href: "/account/limits", group: "My Account", keywords: "limits my limits" },
  { id: "connected-apps", label: "Connected Apps", href: "/account/connected-apps", group: "My Account", keywords: "connected apps consent authorised third party" },
  { id: "my-verification", label: "Identity Verification", href: "/account/verification", group: "My Account", keywords: "identity verification verify myself" },
  { id: "my-idv", label: "Passport Identity Check", href: "/account/identity-proofing", group: "My Account", keywords: "passport identity check chip selfie document photo notice consent proofing" },
  { id: "recovery-codes", label: "Recovery Codes", href: "/account/recovery", group: "My Account", keywords: "recovery codes backup account recovery" },
  { id: "my-privacy", label: "Privacy", href: "/account/privacy", group: "My Account", keywords: "privacy my data consent rights preferences" },
  { id: "idp", label: "Identity Providers (OIDC/SAML)", href: "/admin/identity-providers", group: "Administration", keywords: "identity providers sso federation saml oidc enterprise single sign-on" },
  { id: "verification", label: "Verification", href: "/admin/verification", group: "Verify", keywords: "verification verifications adapters profiles kyc" },
  { id: "credentials", label: "Credentials & Trust", href: "/admin/credentials", group: "Identity & Authority", keywords: "credentials credential issue issuance verifiable trust issuer wallet" },
  { id: "authority", label: "Authority & Approvals", href: "/admin/authority", group: "Identity & Authority", keywords: "authority delegation delegate grants" },
  { id: "mandates", label: "Mandates", href: "/admin/mandates", group: "Identity & Authority", keywords: "mandates agent spending limits" },
  { id: "decisions", label: "Access Decisions", href: "/admin/decisions", group: "Identity & Authority", keywords: "access decisions decision allow deny" },
  { id: "signals", label: "Security Signals", href: "/admin/signals", group: "Operations", keywords: "security signals posture risk" },
  { id: "provisioning", label: "Provisioning (SCIM)", href: "/admin/provisioning", group: "Operations", keywords: "provisioning scim sync users directory" },
  { id: "evidence", label: "Evidence & Audit", href: "/admin/evidence", group: "Operations", keywords: "evidence audit ledger logs trail export" },
  { id: "operator-access", label: "Operator Access", href: "/admin/operator-access", group: "Administration", keywords: "operator access staff support lockbox" },
  { id: "residency", label: "Regions & Residency", href: "/admin/residency", group: "Administration", keywords: "residency data region location" },
  { id: "agents", label: "Agents & Tools", href: "/admin/agents", group: "Identity & Authority", keywords: "agents tools machine automation" },
  { id: "workloads", label: "Workload Identity", href: "/admin/workloads", group: "Identity & Authority", keywords: "workload identity services spiffe" },
  { id: "checks", label: "Verification Checks", href: "/admin/checks", group: "Verify", keywords: "verification checks address contact device proof evidence" },
  { id: "idv-home", label: "Verify Dashboard", href: "/verify-api", group: "Verify", keywords: "identity verification dashboard verify api applications home overview" },
  { id: "command-center", label: "Command Center", href: "/verify-api/command-center", group: "Verify", keywords: "command center verify api cases spend decisions overview status" },
  { id: "idv-cases", label: "Verification Cases", href: "/admin/idv-cases", group: "Verify", keywords: "verification cases review queue identity case decisions" },
  { id: "verification-spend", label: "Verification Spend", href: "/admin/verification-spend", group: "Verify", keywords: "verification spend cost usage charges billing meter" },
  { id: "trust-room", label: "Security Documents", href: "/trust-room", group: "Operations", keywords: "security documents trust room evidence reports download request" },
  { id: "routing", label: "Coverage & Routing", href: "/admin/routing", group: "Verify", keywords: "coverage routing countries markets providers methods release approval" },
  { id: "company-verification", label: "Company Grade & Mandates", href: "/admin/company-verification", group: "Verify", keywords: "company verification kyb grade mandate representative appeal export documents reviewed registry matched authority" },
  { id: "kyb-plus", label: "Company Authority (KYB+)", href: "/admin/kyb-plus", group: "Verify", keywords: "kyb plus company authority beneficial ownership signatories powers" },
  { id: "developers", label: "Developers", href: "/admin/developers", group: "Operations", keywords: "developers api webhooks keys events sdk" },
];

/** Link id (what a packet carries) for a page. The widget turns it into `/guide/out/<id>`, and a fixed-map route redirects. */
export const linkId = (pageId: string): string => `PAGE-${pageId.toUpperCase()}`;

/** The one place a link id becomes a path. Anything not in this map is refused (no open redirect, no caller-supplied destination). */
export const GUIDE_LINKS: Readonly<Record<string, { label: string; href: string }>> = Object.fromEntries(
  PAGES.map((p) => [linkId(p.id), { label: p.label, href: p.href }]),
);

export function pageByLinkId(id: string): GuidePage | undefined {
  return PAGES.find((p) => linkId(p.id) === id);
}

/** The destination for a link id, or undefined. An own-property check: ids such as "constructor" or "__proto__" must never resolve. */
export function guideHref(id: string): string | undefined {
  return Object.hasOwn(GUIDE_LINKS, id) ? GUIDE_LINKS[id]?.href : undefined;
}
