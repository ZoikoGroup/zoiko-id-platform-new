/** The Organization Setup page shows only the setup record the cell returned: its facts, its lists, and the two actions the server allows (accept, activate). */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ToastProvider } from "@zoiko/ui";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => ({ tenant: { me: vi.fn() }, org: { onboarding: vi.fn(), acknowledge: vi.fn(), activate: vi.fn() } }));

vi.mock("@/lib/runtime", () => ({
  useRuntime: () => ({ api: fake, protect: <T,>(run: () => Promise<T>) => run(), session: { authenticated: true, subject: { sub: "u-1" }, csrf: "x" } }),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }), useSearchParams: () => ({ get: () => null }), usePathname: () => "/organizations/current/setup" }));

import type { OnboardingItem, OrgOnboarding } from "@zoiko/api-client";

import { SetupPage } from "./setup-page";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const item = (key: string, title: string, status: OnboardingItem["status"], over: Partial<OnboardingItem> = {}): OnboardingItem => ({
  key,
  title,
  status,
  required: true,
  done: status === "Verified",
  reason: null,
  next_action: null,
  ...over,
});

const record = (over: Partial<OrgOnboarding> = {}): OrgOnboarding => ({
  organization_id: "t-1",
  readiness: "LIMITED_SETUP",
  trust: [item("company", "Legal entity", "Verified"), item("person_assurance", "Your identity", "Required", { reason: "Your identity check is not complete.", next_action: "Verify your identity" })],
  required: [item("controls", "Accept the organizational controls", "Required", { next_action: "Read and accept the controls" })],
  approvers: item("approvers", "Independent approvers", "Required", { required: false }),
  solo: false,
  can_activate: false,
  blockers: ["Your identity: not complete"],
  restrictions: [],
  activated_at: null,
  region: "uk-1",
  acknowledgements: [{ kind: "ORGANIZATIONAL_CONTROLS", version: "2026-10-28", title: "Organizational controls", summary: "How the organization controls privileged access.", accepted: false }],
  policy_version: "2026-10-28",
  ...over,
});

function mount() {
  fake.tenant.me.mockResolvedValue({ tenant_id: "t-1", status: "ACTIVE" });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <SetupPage orgParam="t-1" />
      </ToastProvider>
    </QueryClientProvider>,
  );
}

describe("Organization Setup", () => {
  it("shows the four facts from the record: readiness, the two trust checks and the data region", async () => {
    fake.org.onboarding.mockResolvedValue(record());
    mount();
    const facts = within(await screen.findByRole("list", { name: "Setup summary" }));
    expect(facts.getByText("Limited setup")).toBeTruthy();
    expect(facts.getByText("Verified")).toBeTruthy(); // company
    expect(facts.getByText("Required")).toBeTruthy(); // identity
    expect(facts.getByText("uk-1")).toBeTruthy();
    expect(facts.getByText("Policy 2026-10-28")).toBeTruthy();
  });

  it("lists the trust checks and required setup exactly as the server sent them", async () => {
    fake.org.onboarding.mockResolvedValue(record());
    mount();
    const trust = within(await screen.findByRole("list", { name: "Verification checks" }));
    expect(trust.getByText("Legal entity")).toBeTruthy();
    expect(trust.getByText("Your identity check is not complete.")).toBeTruthy();
    expect(trust.getByRole("link", { name: "Verify your identity" })).toBeTruthy();
    const required = within(screen.getByRole("list", { name: "Required setup" }));
    expect(required.getByText("Accept the organizational controls")).toBeTruthy();
  });

  it("accepting the controls records that version, and nothing else is offered to accept", async () => {
    fake.org.onboarding.mockResolvedValue(record());
    fake.org.acknowledge.mockResolvedValue({});
    mount();
    await userEvent.click(await screen.findByRole("button", { name: "Accept organizational controls" }));
    await waitFor(() => expect(fake.org.acknowledge).toHaveBeenCalled());
    expect(fake.org.acknowledge.mock.calls[0]![0]).toBe("t-1");
    expect(fake.org.acknowledge.mock.calls[0]![1]).toMatchObject({ kind: "ORGANIZATIONAL_CONTROLS", version: "2026-10-28" });
    expect(screen.queryByRole("button", { name: /Accept region/i })).toBeNull();
  });

  it("while activation is blocked it says why, links to the fix, and the button is off", async () => {
    fake.org.onboarding.mockResolvedValue(record());
    mount();
    expect(await screen.findByText("Activation is not available yet:")).toBeTruthy();
    expect(screen.getByText(/Your identity: not complete/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Fix this" })).toBeTruthy();
    expect((screen.getByRole("button", { name: "Activate organization" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("an active organization says so and offers no activation", async () => {
    fake.org.onboarding.mockResolvedValue(
      record({ readiness: "ACTIVE", can_activate: false, blockers: [], activated_at: "2026-11-23T12:23:20Z", trust: [item("company", "Legal entity", "Verified"), item("person_assurance", "Your identity", "Verified")], acknowledgements: [] }),
    );
    mount();
    expect(await screen.findByText("This organization is active.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Activate organization" })).toBeNull();
  });
});
