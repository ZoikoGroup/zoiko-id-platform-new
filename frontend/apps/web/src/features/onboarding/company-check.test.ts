import type { OnboardingItem, OrgOnboarding } from "@zoiko/api-client";
import { describe, expect, it } from "vitest";

import { companyCheck, trustItem } from "./company-check";

const item = (key: string, status: OnboardingItem["status"], over: Partial<OnboardingItem> = {}): OnboardingItem => ({
  key,
  title: key,
  status,
  required: true,
  done: status === "Verified",
  reason: null,
  next_action: null,
  ...over,
});
const setup = (...trust: OnboardingItem[]) => ({ organization_id: "t-1", readiness: "DRAFT", trust }) as unknown as OrgOnboarding;

describe("companyCheck", () => {
  it("is verified only when the server's company item is Verified and done", () => {
    const c = companyCheck(setup(item("company", "Verified"), item("person_assurance", "Verified")));
    expect(c).toMatchObject({ state: "verified", verified: true, word: "Verified", tone: "ok" });
  });

  it("a Verified word without the done flag is not read as complete", () => {
    const c = companyCheck(setup(item("company", "Verified", { done: false })));
    expect(c.verified).toBe(false);
    expect(c.state).toBe("unknown");
  });

  it("every other status keeps the verify step open, in the server's words", () => {
    expect(companyCheck(setup(item("company", "Required", { next_action: "Find your company." })))).toMatchObject({ state: "not_started", verified: false, detail: "Find your company." });
    expect(companyCheck(setup(item("company", "Needs action", { reason: "Upload the certificate." })))).toMatchObject({ state: "needs_action", detail: "Upload the certificate." });
    expect(companyCheck(setup(item("company", "In review")))).toMatchObject({ state: "in_review", verified: false });
    expect(companyCheck(setup(item("company", "Restricted")))).toMatchObject({ state: "restricted", verified: false });
  });

  it("claims nothing when the checklist is missing or has no company item", () => {
    expect(companyCheck(undefined)).toMatchObject({ state: "unknown", verified: false });
    expect(companyCheck(setup(item("person_assurance", "Verified")))).toMatchObject({ state: "unknown", verified: false });
  });

  it("reads the identity check from the same list", () => {
    const o = setup(item("company", "Required"), item("person_assurance", "Verified"));
    expect(trustItem(o, "person_assurance")?.done).toBe(true);
    expect(trustItem(o, "company")?.done).toBe(false);
  });
});
