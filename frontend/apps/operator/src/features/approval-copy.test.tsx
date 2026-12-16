/** One operator runs governed mode (CR-195): the screens say so, and say the customer's lockbox is never skipped. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ToastProvider } from "@zoiko/ui";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => ({
  capabilities: vi.fn(),
  requests: vi.fn(),
  reviews: vi.fn(),
}));

vi.mock("@/lib/runtime", () => ({
  useRuntime: () => ({ api: fake, protect: <T,>(run: () => Promise<T>) => run(), session: { authenticated: true, subject: { sub: "op-1" }, csrf: "x" } }),
}));

import {
  approvalsDescription,
  approvalsNeededText,
  approveSuccessText,
  BREAK_GLASS_DESCRIPTION,
  BREAK_GLASS_HINT,
  modeText,
  reviewsDescription,
  separationOfDutiesText,
} from "./approval-copy";
import { ApprovalsPage } from "./approvals";
import { ACTIONS } from "./commercial/actions";
import { ActionForm } from "./commercial/action-form";
import { useSingleApprover } from "./commercial/mode";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function caps(mode: "governed" | "direct", singleApprover?: boolean) {
  return { items: [], separation_of_duties: [], break_glass_max_minutes: 60, mode, single_approver: singleApprover };
}

function Probe() {
  return <span>{useSingleApprover() ? "single" : "governed"}</span>;
}

function mount(ui: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <main>{ui}</main>
      </ToastProvider>
    </QueryClientProvider>,
  );
}

describe("the words follow how the cell runs the operator plane", () => {
  it("says a second person is needed in governed mode and that you may approve your own requests with one operator", () => {
    expect(approvalsDescription(false)).toMatch(/never approve your own request/);
    expect(approvalsDescription(true)).toMatch(/approve your own requests/);
    expect(approveSuccessText("REQUESTED", false)).toMatch(/second approver is still required/);
    expect(approveSuccessText("REQUESTED", true)).toBe("Approval recorded");
    expect(approveSuccessText("APPROVED", true)).toMatch(/requester can activate/);
    expect(approvalsNeededText(2, false)).toBe("Two people");
    expect(approvalsNeededText(1, false)).toBe("One independent approver");
    expect(approvalsNeededText(2, true)).toBe("One approval (yours)");
  });

  it("keeps the rule about powers that must never be concentrated, and drops the one about pairs", () => {
    expect(separationOfDutiesText(true)).toMatch(/must never sit in one account/);
    expect(separationOfDutiesText(false)).toMatch(/at most one capability of each set/);
    expect(reviewsDescription(true)).toMatch(/review your own/);
    expect(reviewsDescription(false)).toMatch(/someone other than the operator/);
  });

  it("never says the customer's lockbox is skipped in an emergency", () => {
    for (const text of [BREAK_GLASS_DESCRIPTION, BREAK_GLASS_HINT]) {
      expect(text).toMatch(/lockbox/);
      expect(text).not.toMatch(/without (approvals or )?the customer lockbox/);
      expect(text).not.toMatch(/approvals and the lockbox do not/);
    }
  });

  it("names the mode on the profile", () => {
    expect(modeText("governed", false)).toMatch(/Governed \(access requests/);
    expect(modeText("governed", true)).toMatch(/single approver/);
    expect(modeText("direct", false)).toMatch(/Single operator/);
  });
});

describe("the cell tells the console which mode it runs", () => {
  it.each([
    [caps("governed"), "governed"],
    [caps("governed", false), "governed"],
    [caps("governed", true), "single"],
    [caps("direct", true), "single"],
    [caps("direct"), "single"],
  ])("%#", async (answer, expected) => {
    fake.capabilities.mockResolvedValue(answer);
    mount(<Probe />);
    await waitFor(() => expect(screen.getByText(expected)).toBeTruthy());
  });

  it("shows the approvals page in words that match: governed refuses self-approval, single approver allows it", async () => {
    fake.requests.mockResolvedValue({ items: [] });
    fake.capabilities.mockResolvedValue(caps("governed"));
    const first = mount(<ApprovalsPage />);
    await waitFor(() => expect(screen.getByText(/never approve your own request/)).toBeTruthy());
    first.unmount();
    fake.capabilities.mockResolvedValue(caps("governed", true));
    mount(<ApprovalsPage />);
    await waitFor(() => expect(screen.getByText(/approve your own requests/)).toBeTruthy());
  });

  it("does not ask a single operator for a second person's ID, and still asks in governed mode", async () => {
    const override = ACTIONS.find((a) => a.fields.some((f) => f.key === "approver_id"));
    expect(override, "an action that names an approver").toBeTruthy();
    fake.capabilities.mockResolvedValue(caps("governed"));
    const first = mount(<ActionForm action={override!} />);
    await waitFor(() => expect(screen.getByLabelText(/Approver \(another operator/)).toBeTruthy());
    first.unmount();
    fake.capabilities.mockResolvedValue(caps("governed", true));
    mount(<ActionForm action={override!} />);
    await waitFor(() => expect(screen.queryByLabelText(/Approver \(another operator/)).toBeNull());
    expect(screen.getByText(/Capability key/)).toBeTruthy(); // the rest of the form is still there
  });
});
