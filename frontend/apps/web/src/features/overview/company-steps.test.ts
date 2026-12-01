import type { Connector, IntegrationApplication, KybAssertion, TenantDomain } from "@zoiko/api-client";
import { describe, expect, it } from "vitest";

import { companySteps, verificationState } from "./company-steps";

const domain = (status: TenantDomain["status"]) => ({ domain_id: "d", domain: "example.com", status }) as TenantDomain;
const app = (status: IntegrationApplication["status"], pep: string | null = null) => ({ application_id: "a", status, pep_client_id: pep }) as IntegrationApplication;
const connector = (connector_type: Connector["connector_type"], health: Connector["health"] = "HEALTHY") => ({ connector_id: "c", connector_type, health }) as Connector;
const kyb = (grade: KybAssertion["grade"], nowGrade?: KybAssertion["grade"]) =>
  ({ grade, label: grade, claims: [], reasons: [], recheck_due: null, permitted_actions: [], ...(nowGrade ? { now: { grade: nowGrade, label: nowGrade, reasons: [], lowered_since_assessed: true } } : {}) }) as KybAssertion;

const done = (steps: ReturnType<typeof companySteps>) => steps.filter((s) => s.done).map((s) => s.id);

describe("companySteps", () => {
  it("a new company has nothing done, and lists seven steps", () => {
    const steps = companySteps({ status: "DRAFT" });
    expect(steps).toHaveLength(7);
    expect(done(steps)).toEqual([]);
  });

  it("company verification follows the KYB grade, never the stage: a live workspace at K0 is not verified", () => {
    expect(done(companySteps({ status: "ACTIVE", kyb: kyb("K0") }))).not.toContain("company");
    expect(done(companySteps({ status: "ACTIVE", kyb: kyb("K1") }))).not.toContain("company");
    expect(done(companySteps({ status: "CONFIGURING", kyb: kyb("K2") }))).toContain("company");
    expect(done(companySteps({ status: "CONFIGURING", kyb: kyb("K3", "K1") }))).not.toContain("company"); // lowered since assessed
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

describe("verificationState", () => {
  it("claims nothing when the grade could not be read", () => {
    expect(verificationState("ACTIVE", undefined).label).toBe("Unknown");
  });
  it("follows the grade first, then the stage for an unverified company", () => {
    expect(verificationState("ACTIVE", kyb("K0")).label).toBe("Unverified");
    expect(verificationState("DRAFT", kyb("K0")).label).toBe("Not started");
    expect(verificationState("ORGANIZATION_VERIFYING", kyb("K0")).label).toBe("In progress");
    expect(verificationState("ACTIVE", kyb("K1")).label).toBe("Documents reviewed");
    expect(verificationState("ACTIVE", kyb("K2")).label).toBe("Verified");
    expect(verificationState("ACTIVE", kyb("K4", "K0")).label).toBe("Unverified");
  });
});
