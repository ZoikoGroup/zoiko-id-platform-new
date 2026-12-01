import type { Connector, IntegrationApplication, TenantDomain } from "@zoiko/api-client";
import { describe, expect, it } from "vitest";

import { companySteps, verificationState } from "./company-steps";

const domain = (status: TenantDomain["status"]) => ({ domain_id: "d", domain: "example.com", status }) as TenantDomain;
const app = (status: IntegrationApplication["status"], pep: string | null = null) => ({ application_id: "a", status, pep_client_id: pep }) as IntegrationApplication;
const connector = (connector_type: Connector["connector_type"], health: Connector["health"] = "HEALTHY") => ({ connector_id: "c", connector_type, health }) as Connector;

const done = (steps: ReturnType<typeof companySteps>) => steps.filter((s) => s.done).map((s) => s.id);

describe("companySteps", () => {
  it("a new company has nothing done, and lists seven steps", () => {
    const steps = companySteps({ status: "DRAFT" });
    expect(steps).toHaveLength(7);
    expect(done(steps)).toEqual([]);
  });

  it("only a verified domain counts, not a pending one", () => {
    expect(done(companySteps({ status: "DRAFT", domains: [domain("PENDING")] }))).not.toContain("domain");
    expect(done(companySteps({ status: "DRAFT", domains: [domain("VERIFIED")] }))).toContain("domain");
  });

  it("a retired application does not count as registered; an active one with an AUTHZEN client is an enforcement point", () => {
    expect(done(companySteps({ status: "CONFIGURING", apps: [app("RETIRED")] }))).not.toContain("application");
    expect(done(companySteps({ status: "CONFIGURING", apps: [app("TESTING", "pep-1")] }))).toEqual(["company", "application"]);
    expect(done(companySteps({ status: "CONFIGURING", apps: [app("ACTIVE", "pep-1")] }))).toContain("enforcement");
  });

  it("provisioning needs a people source that is not quarantined", () => {
    expect(done(companySteps({ status: "DRAFT", connectors: [connector("WEBHOOK")] }))).not.toContain("provisioning");
    expect(done(companySteps({ status: "DRAFT", connectors: [connector("SCIM", "QUARANTINED")] }))).not.toContain("provisioning");
    expect(done(companySteps({ status: "DRAFT", connectors: [connector("OIDC_IDP")] }))).toContain("provisioning");
  });

  it("the stage drives company verification, checks and go-live", () => {
    expect(done(companySteps({ status: "SHADOW" }))).toEqual(["company", "checks"]);
    expect(done(companySteps({ status: "ACTIVE" }))).toEqual(["company", "checks", "live"]);
  });
});

describe("verificationState", () => {
  it("follows the company's stage", () => {
    expect(verificationState("DRAFT").label).toBe("Not started");
    expect(verificationState("ORGANIZATION_VERIFYING").label).toBe("In progress");
    expect(verificationState("CONFIGURING").label).toBe("Verified");
    expect(verificationState("SUSPENDED")).toEqual({ label: "Suspended", tone: "warn" });
  });
});
