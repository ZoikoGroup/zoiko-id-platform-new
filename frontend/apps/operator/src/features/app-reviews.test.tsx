/** App reviews against a mocked client: a person decides, a reason is needed to reject or suspend. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ToastProvider } from "@zoiko/ui";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => ({
  appReviews: { queue: vi.fn(), app: vi.fn(), approve: vi.fn(), reject: vi.fn(), suspend: vi.fn(), reinstate: vi.fn() },
}));

vi.mock("@/lib/runtime", () => ({
  useRuntime: () => ({ api: fake, protect: <T,>(run: () => Promise<T>) => run(), session: { authenticated: true, subject: { sub: "op-1" }, csrf: "x" } }),
}));

import { actionsFor, AppReviewsPage } from "./app-reviews";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const APP = {
  client_id: "acme-payroll-1",
  application_status: "ACTIVE",
  approval_status: "SUBMITTED",
  evidence: null,
  submitted_by: "p-1",
  submitted_at: "2027-01-02T08:00:00Z",
  review: { reviewer: null, decided_at: null, reason: null },
  suspension: null,
};

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <main>
          <AppReviewsPage />
        </main>
      </ToastProvider>
    </QueryClientProvider>,
  );
}

describe("what can be done", () => {
  it("follows where the app stands", () => {
    expect(actionsFor({ application_status: "ACTIVE", approval_status: "SUBMITTED" })).toEqual(["approve", "reject", "suspend"]);
    expect(actionsFor({ application_status: "SUSPENDED", approval_status: "APPROVED" })).toEqual(["reinstate"]);
    expect(actionsFor({ application_status: "RETIRED", approval_status: "SUBMITTED" })).toEqual(["reject"]);
    expect(actionsFor({ application_status: "RETIRED", approval_status: "NOT_SUBMITTED" })).toEqual([]);
  });
});

describe("the page", { timeout: 20_000 }, () => {
  it("opens a waiting app and suspends it only once a reason is given", async () => {
    fake.appReviews.queue.mockResolvedValue({ items: [{ client_id: APP.client_id, submitted_at: APP.submitted_at }] });
    fake.appReviews.app.mockResolvedValue(APP);
    fake.appReviews.suspend.mockResolvedValue({ ...APP, application_status: "SUSPENDED" });
    mount();
    await userEvent.click(await screen.findByText(APP.client_id));
    const suspend = (await screen.findByRole("button", { name: "Suspend now" })) as HTMLButtonElement;
    expect(suspend.disabled).toBe(true);
    await userEvent.type(screen.getByLabelText(/Reason/), "Reported as compromised.");
    await userEvent.click(suspend);
    await waitFor(() => expect(fake.appReviews.suspend).toHaveBeenCalledWith(APP.client_id, "Reported as compromised."));
  });
});
