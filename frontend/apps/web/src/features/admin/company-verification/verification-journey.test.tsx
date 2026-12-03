/** The three steps from sign-up to onboarding, rendered for real against a mocked client: it shows what the server decided and offers the one step to do now. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => ({ idv: { cases: vi.fn() }, tenant: { me: vi.fn() }, org: { onboarding: vi.fn() } }));
/** The server's setup checklist: the claim's company check and the person's own identity check. */
const checklist = (company: "Required" | "In review" | "Verified") => ({
  organization_id: "t-1",
  readiness: "DRAFT",
  trust: [
    { key: "company", title: "Company", status: company, required: true, done: company === "Verified", reason: null, next_action: null },
    { key: "person_assurance", title: "Identity", status: "Verified", required: true, done: true, reason: null, next_action: null },
  ],
});
const workspace = (status: string) => ({ tenant_id: "t-1", status });

vi.mock("@/lib/runtime", () => ({
  useRuntime: () => ({ api: fake, protect: <T,>(run: () => Promise<T>) => run(), session: { authenticated: true, subject: { sub: "u-1" }, csrf: "x" } }),
}));

import { VerificationJourney } from "./verification-journey";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <VerificationJourney />
    </QueryClientProvider>,
  );
}

const steps = () => within(screen.getByRole("list", { name: "Verification steps" })).getAllByRole("listitem");

describe("get your company verified", () => {
  it("starts with identity and offers only that step", async () => {
    fake.idv.cases.mockResolvedValue({ items: [] });
    fake.tenant.me.mockResolvedValue(workspace("ORGANIZATION_VERIFYING"));
    fake.org.onboarding.mockResolvedValue(checklist("Required"));
    mount();
    await screen.findByRole("list", { name: "Verification steps" });
    const [identity, company, onboarding] = steps();
    expect(within(identity!).getByRole("link", { name: "Verify your identity" }).getAttribute("href")).toContain("/account/identity-proofing?next=");
    expect(within(company!).queryByRole("link")).toBeNull(); // locked until identity is done
    expect(within(onboarding!).queryByRole("link")).toBeNull();
    expect(identity!.getAttribute("aria-current")).toBe("step");
  });

  it("offers the company step, and nothing else, once identity is approved", async () => {
    fake.idv.cases.mockResolvedValue({ items: [{ decision: "APPROVED" }] });
    fake.tenant.me.mockResolvedValue(workspace("ORGANIZATION_VERIFYING"));
    fake.org.onboarding.mockResolvedValue(checklist("Required"));
    mount();
    expect(await screen.findByText("Your identity is verified.")).toBeTruthy();
    const [identity, company, onboarding] = steps();
    expect(within(identity!).queryByRole("link")).toBeNull();
    expect(within(company!).getByRole("link", { name: "Verify your company" }).getAttribute("href")).toBe("/admin/organization/claim");
    expect(within(onboarding!).queryByRole("link")).toBeNull();
  });

  it("opens onboarding once the company is verified", async () => {
    fake.idv.cases.mockResolvedValue({ items: [{ decision: "APPROVED" }] });
    fake.tenant.me.mockResolvedValue(workspace("ORGANIZATION_VERIFYING"));
    fake.org.onboarding.mockResolvedValue(checklist("Verified"));
    mount();
    expect(await screen.findByText(/Your company is verified\. Set up domains/)).toBeTruthy();
    const [, , onboarding] = steps();
    expect(within(onboarding!).getByRole("link", { name: "Go to onboarding" }).getAttribute("href")).toBe("/admin/onboarding");
    expect(onboarding!.getAttribute("aria-current")).toBe("step");
  });

  it("does not call a live workspace's company verified while its company check is incomplete", async () => {
    fake.idv.cases.mockResolvedValue({ items: [{ decision: "APPROVED" }] });
    fake.tenant.me.mockResolvedValue(workspace("ACTIVE")); // the stage is not what decides
    fake.org.onboarding.mockResolvedValue(checklist("Required"));
    mount();
    expect(await screen.findByText(/Find your company and upload its certificate/)).toBeTruthy();
    expect(screen.queryByText("Your company is verified.")).toBeNull();
    const [, company, onboarding] = steps();
    expect(within(company!).getByRole("link", { name: "Verify your company" }).getAttribute("href")).toBe("/admin/organization/claim");
    expect(within(onboarding!).queryByRole("link")).toBeNull();
  });

  it("once the claim's company check is complete, the verify step is gone for good, whatever the KYB grade", async () => {
    fake.idv.cases.mockResolvedValue({ items: [{ decision: "APPROVED" }] });
    fake.tenant.me.mockResolvedValue(workspace("CONFIGURING"));
    fake.org.onboarding.mockResolvedValue(checklist("Verified"));
    mount();
    expect(await screen.findByText(/Your company is verified. Set up domains/)).toBeTruthy();
    const [, company, onboarding] = steps();
    expect(within(company!).queryByRole("link", { name: "Verify your company" })).toBeNull();
    expect(within(onboarding!).getByRole("link", { name: "Go to onboarding" }).getAttribute("href")).toBe("/admin/onboarding");
  });

  it("once onboarding is finished and the workspace is live, nothing is left to continue to", async () => {
    fake.idv.cases.mockResolvedValue({ items: [{ decision: "APPROVED" }] });
    fake.tenant.me.mockResolvedValue(workspace("ACTIVE"));
    fake.org.onboarding.mockResolvedValue(checklist("Verified"));
    mount();
    expect(await screen.findByText("Onboarding is complete. Your company is live.")).toBeTruthy();
    const [, , onboarding] = steps();
    expect(within(onboarding!).queryByRole("link")).toBeNull();
    expect(within(onboarding!).getByText("Done")).toBeTruthy();
    expect(screen.queryByText("Go to onboarding")).toBeNull();
  });

  it("does not call a person verified because a check was started", async () => {
    fake.idv.cases.mockResolvedValue({ items: [{ decision: "REVIEW_REQUIRED" }, { decision: "INDETERMINATE" }] });
    fake.tenant.me.mockResolvedValue(workspace("ORGANIZATION_VERIFYING"));
    fake.org.onboarding.mockResolvedValue(checklist("Required"));
    mount();
    expect(await screen.findByText(/Photograph an identity document/)).toBeTruthy();
    expect(screen.queryByText("Your identity is verified.")).toBeNull();
  });
});
