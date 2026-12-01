/** The Company Overview's onboarding checklist, worked out only from what the cell returned: the company's stage,
 * its domains, applications and connectors. Nothing is assumed done; a list that has not loaded counts as not done. */
import type { Connector, IntegrationApplication, KybAssertion, TenantDomain, TenantStatus } from "@zoiko/api-client";

import { currentGrade, isVerifiedGrade } from "@/features/admin/company-verification/logic";
import { lifecycleIndex } from "@/features/onboarding/shared";

export type CompanyStep = { id: string; title: string; description: string; href: string; done: boolean };

export type CompanyFacts = {
  status: TenantStatus;
  /** The company's KYB assertion (`GET /v1/kyb/assertions`): the only source for "is the company verified". */
  kyb?: KybAssertion;
  domains?: TenantDomain[];
  apps?: IntegrationApplication[];
  connectors?: Connector[];
};

export { currentGrade, isVerifiedGrade };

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
      href: "/admin/company-verification",
      // The stage alone is not proof: a workspace can be past verification while its company is still K0.
      done: isVerifiedGrade(currentGrade(f.kyb)),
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

export type VerificationState = { label: string; tone: "neutral" | "info" | "ok" | "warn"; detail: string };

/** The company's verification as its KYB grade says, never from the workspace stage. `kyb` undefined means the
 * grade could not be read: then nothing is claimed. */
export function verificationState(status: TenantStatus, kyb: KybAssertion | undefined): VerificationState {
  if (!kyb) return { label: "Unknown", tone: "neutral", detail: "The company's verification grade could not be read right now." };
  const grade = currentGrade(kyb);
  const label = kyb.now?.label ?? kyb.label;
  if (isVerifiedGrade(grade)) return { label: "Verified", tone: "ok", detail: `${grade} · ${label}. The company is matched against its official register.` };
  if (grade === "K1")
    return { label: "Documents reviewed", tone: "warn", detail: "K1 · Documents were reviewed, but the company is not matched against its official register yet." };
  if (status === "DRAFT") return { label: "Not started", tone: "neutral", detail: "Complete company verification to unlock more features, including domain verification." };
  if (status === "ORGANIZATION_VERIFYING")
    return { label: "In progress", tone: "info", detail: "Company verification is under way. Finish the remaining checks to unlock more features." };
  return { label: "Unverified", tone: "warn", detail: "K0 · The company is not verified against its official register. Complete company verification." };
}
