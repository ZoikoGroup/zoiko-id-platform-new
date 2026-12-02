/** The Alerts & Tasks page shows only what the cell returned: its summary and its alerts, with acknowledge and resolve where they apply. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ToastProvider } from "@zoiko/ui";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => ({ alerts: { list: vi.fn(), summary: vi.fn(), acknowledge: vi.fn(), resolve: vi.fn() } }));

vi.mock("@/lib/runtime", () => ({
  useRuntime: () => ({ api: fake, protect: <T,>(run: () => Promise<T>) => run(), session: { authenticated: true, subject: { sub: "u-1" }, csrf: "x" } }),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }), useSearchParams: () => ({ get: () => null }), usePathname: () => "/alerts" }));

import type { PlatformAlert } from "@zoiko/api-client";

import { AlertsPage } from "./alerts-page";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const alert = (over: Partial<PlatformAlert>): PlatformAlert => ({
  alert_id: "a-1",
  severity: "HIGH",
  kind: "integration.failing",
  title: "An integration is failing",
  body: "",
  object_type: "connector",
  object_ref: "connector:c-1",
  href: "/admin/integrations",
  recommended_action: "Check the connector credentials.",
  is_task: false,
  mandatory: true,
  state: "OPEN",
  occurrences: 1,
  first_seen_at: "2026-12-01T06:00:00Z",
  last_seen_at: "2026-12-01T06:00:00Z",
  acknowledged_by: null,
  acknowledged_at: null,
  resolved_by: null,
  resolved_at: null,
  ...over,
});

const summary = { open: 3, unacknowledged: 2, by_severity: { CRITICAL: 1, HIGH: 2, MEDIUM: 0, INFO: 0 } };

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <AlertsPage />
      </ToastProvider>
    </QueryClientProvider>,
  );
}

describe("Alerts & Tasks", () => {
  it("shows the server's counts and nothing invented", async () => {
    fake.alerts.summary.mockResolvedValue(summary);
    fake.alerts.list.mockResolvedValue({ items: [] });
    mount();
    const cards = within(await screen.findByRole("list", { name: "Alert summary" }));
    expect(await cards.findByText("3")).toBeTruthy(); // open
    expect(cards.getAllByText("2")).toHaveLength(2); // not yet acknowledged and high both read 2
    expect(cards.getByText("1")).toBeTruthy(); // critical
  });

  it("an empty inbox says so, and shows no rows", async () => {
    fake.alerts.summary.mockResolvedValue({ open: 0, unacknowledged: 0, by_severity: { CRITICAL: 0, HIGH: 0, MEDIUM: 0, INFO: 0 } });
    fake.alerts.list.mockResolvedValue({ items: [] });
    mount();
    expect(await screen.findByText("Nothing needs your attention")).toBeTruthy();
    expect(screen.getByText("Nothing open.")).toBeTruthy();
  });

  it("lists the alerts the cell returned, with their own title, action and object", async () => {
    fake.alerts.summary.mockResolvedValue(summary);
    fake.alerts.list.mockResolvedValue({ items: [alert({ is_task: true, occurrences: 3 })] });
    mount();
    const cards = within(await screen.findByRole("list", { name: "Alerts and tasks" }));
    expect(cards.getByText("An integration is failing")).toBeTruthy();
    expect(cards.getByText("Check the connector credentials.")).toBeTruthy();
    expect(cards.getByText("connector:c-1")).toBeTruthy();
    expect(cards.getByText("Task")).toBeTruthy();
    expect(cards.getByText(/3 occurrences/)).toBeTruthy();
    expect(cards.getByRole("link", { name: "Open" }).getAttribute("href")).toBe("/admin/integrations");
  });

  it("offers Acknowledge only on an open alert, and Resolve on any that is not resolved", async () => {
    fake.alerts.summary.mockResolvedValue(summary);
    fake.alerts.list.mockResolvedValue({
      items: [
        alert({ alert_id: "open", title: "Open one", state: "OPEN" }),
        alert({ alert_id: "seen", title: "Seen one", state: "ACKNOWLEDGED", acknowledged_at: "2026-12-01T07:00:00Z" }),
        alert({ alert_id: "done", title: "Done one", state: "RESOLVED", resolved_at: "2026-12-01T08:00:00Z" }),
      ],
    });
    mount();
    const cards = within(await screen.findByRole("list", { name: "Alerts and tasks" }));
    const row = (title: string) => within(cards.getByText(title).closest("li") as HTMLElement);
    expect(row("Open one").getByRole("button", { name: "Acknowledge" })).toBeTruthy();
    expect(row("Open one").getByRole("button", { name: "Resolve" })).toBeTruthy();
    expect(row("Seen one").queryByRole("button", { name: "Acknowledge" })).toBeNull();
    expect(row("Seen one").getByRole("button", { name: "Resolve" })).toBeTruthy();
    expect(row("Done one").queryByRole("button")).toBeNull();
  });

  it("Resolve calls the server for that alert only", async () => {
    fake.alerts.summary.mockResolvedValue(summary);
    fake.alerts.list.mockResolvedValue({ items: [alert({ alert_id: "a-7", title: "Seven" })] });
    fake.alerts.resolve.mockResolvedValue(alert({ alert_id: "a-7", state: "RESOLVED" }));
    mount();
    const cards = within(await screen.findByRole("list", { name: "Alerts and tasks" }));
    await userEvent.click(cards.getByRole("button", { name: "Resolve" }));
    await waitFor(() => expect(fake.alerts.resolve).toHaveBeenCalledWith("a-7"));
  });
});
