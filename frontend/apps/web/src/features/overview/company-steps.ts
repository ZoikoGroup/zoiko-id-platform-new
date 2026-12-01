/** The Company Overview's onboarding checklist, worked out only from what the cell returned: the company's stage,
 * its domains, applications and connectors. Nothing is assumed done; a list that has not loaded counts as not done. */
import type { Connector, IntegrationApplication, TenantDomain, TenantStatus } from "@zoiko/api-client";

import { lifecycleIndex } from "@/features/onboarding/shared";

export type CompanyStep = { id: string; title: string; description: string; href: string; done: boolean };

export type CompanyFacts = {
  status: TenantStatus;
  domains?: TenantDomain[];
  apps?: IntegrationApplication[];
  connectors?: Connector[];
};

/** Connectors that bring people in: a directory or HR feed, or an identity provider. */
const PEOPLE_SOURCES = new Set(["SCIM", "HRIS", "DIRECTORY", "OIDC_IDP", "SAML_IDP"]);

export function companySteps(f: CompanyFacts): CompanyStep[] {
  const at = lifecycleIndex(f.status);
  const reached = (s: TenantStatus) => at >= lifecycleIndex(s);
  const liveApps = (f.apps ?? []).filter((a) => a.status !== "RETIRED");
  return [
    {
      id: "company",
      title: "Verify your company",
      description: "Confirm your company details and complete verification.",
      href: "/admin/organization",
      done: reached("CONFIGURING"),
    },
    {
      id: "domain",
      title: "Add a domain",
      description: "Add and verify your company domain.",
      href: "/admin/domains",
      done: (f.domains ?? []).some((d) => d.status === "VERIFIED"),
    },
    {
      id: "application",
      title: "Register an application",
      description: "Add the first application that will use Zoiko iD.",
      href: "/admin/applications",
      done: liveApps.length > 0,
    },
    {
      id: "provisioning",
      title: "Configure provisioning",
      description: "Connect your HR system or identity provider.",
      href: "/admin/provisioning",
      done: (f.connectors ?? []).some((c) => PEOPLE_SOURCES.has(c.connector_type) && c.health !== "QUARANTINED"),
    },
    {
      id: "enforcement",
      title: "Connect an enforcement point",
      description: "Activate an application that asks Zoiko iD for access decisions (AUTHZEN).",
      href: "/admin/applications",
      done: liveApps.some((a) => a.status === "ACTIVE" && Boolean(a.pep_client_id)),
    },
    {
      id: "checks",
      title: "Run checks and activate",
      description: "Pass the required checks and start watching decisions in shadow.",
      href: "/admin/onboarding",
      done: reached("SHADOW"),
    },
    {
      id: "live",
      title: "Go live",
      description: "Review and approve for live use.",
      href: "/admin/onboarding",
      done: f.status === "ACTIVE",
    },
  ];
}

/** "Not started", "In progress" or "Verified", from the company's stage; off-path stages say what they are. */
export function verificationState(status: TenantStatus): { label: string; tone: "neutral" | "info" | "ok" | "warn" } {
  if (status === "DRAFT") return { label: "Not started", tone: "neutral" };
  if (status === "ORGANIZATION_VERIFYING") return { label: "In progress", tone: "info" };
  if (lifecycleIndex(status) >= lifecycleIndex("CONFIGURING")) return { label: "Verified", tone: "ok" };
  const t = status.replace(/_/g, " ").toLowerCase();
  return { label: t.charAt(0).toUpperCase() + t.slice(1), tone: "warn" };
}
