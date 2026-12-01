import type { Connector, IntegrationApplication, TenantDomain } from "@zoiko/api-client";
import { describe, expect, it } from "vitest";

import { companySteps } from "./company-steps";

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

  it("company verification follows the claim's company check, not the stage: a live workspace whose check is incomplete is not verified", () => {
    expect(done(companySteps({ status: "ACTIVE" }))).not.toContain("company"); // nothing read yet
    expect(done(companySteps({ status: "ACTIVE", companyVerified: false }))).not.toContain("company");
    expect(done(companySteps({ status: "DRAFT", companyVerified: true }))).toContain("company"); // verified, whatever stage the workspace shows
  });

  it("once the company check is complete the step is done and never offered again", () => {
    const s = companySteps({ status: "CONFIGURING", companyVerified: true }).find((x) => x.id === "company");
    expect(s?.done).toBe(true);
  });

  it("only a verified domain counts, not a pending one", () => {
    expect(done(companySteps({ status: "DRAFT", domains: [domain("PENDING")] }))).not.toContain("domain");
    expect(done(companySteps({ status: "DRAFT", domains: [domain("VERIFIED")] }))).toContain("domain");
  });

  it("a retired application does not count; an active one with an AUTHZEN client is an enforcement point", () => {
    expect(done(companySteps({ status: "CONFIGURING", apps: [app("RETIRED")] }))).not.toContain("application");
    expect(done(companySteps({ status: "CONFIGURING", apps: [app("TESTING", "pep-1")] }))).toEqual(["application"]);
    expect(done(companySteps({ status: "CONFIGURING", apps: [app("ACTIVE", "pep-1")] }))).toContain("enforcement");
  });

  it("provisioning needs a people source that is not quarantined", () => {
    expect(done(companySteps({ status: "DRAFT", connectors: [connector("WEBHOOK")] }))).not.toContain("provisioning");
    expect(done(companySteps({ status: "DRAFT", connectors: [connector("SCIM", "QUARANTINED")] }))).not.toContain("provisioning");
    expect(done(companySteps({ status: "DRAFT", connectors: [connector("OIDC_IDP")] }))).toContain("provisioning");
  });

  it("the stage drives checks and go-live", () => {
    expect(done(companySteps({ status: "SHADOW" }))).toEqual(["checks"]);
    expect(done(companySteps({ status: "ACTIVE" }))).toEqual(["checks", "live"]);
  });
});
