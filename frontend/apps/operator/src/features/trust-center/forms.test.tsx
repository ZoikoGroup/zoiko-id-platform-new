/** The Trust Center forms ask for what the operator can choose, from the cell's own lists, instead of an id or a code to type. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ToastProvider } from "@zoiko/ui";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => ({
  trustCenter: { advisories: vi.fn(), draftAdvisory: vi.fn(), approveAdvisory: vi.fn(), recordSnapshot: vi.fn(), recordEvidence: vi.fn() },
  ops: { incidents: vi.fn(), services: vi.fn() },
  regulatory: { countryOpenings: vi.fn() },
}));

vi.mock("@/lib/runtime", () => ({
  useRuntime: () => ({ api: fake, protect: <T,>(run: () => Promise<T>) => run(), session: { authenticated: true, subject: { sub: "op-1" }, csrf: "x" } }),
}));

import { Advisories, RecordEvidence, RecordFigure } from "./forms";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function mount(ui: React.ReactNode) {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ToastProvider>
        <main>{ui}</main>
      </ToastProvider>
    </QueryClientProvider>,
  );
}

function stub() {
  fake.trustCenter.advisories.mockResolvedValue({ items: [] });
  fake.ops.incidents.mockResolvedValue({ incidents: [{ incident_id: "4ecc9d27-167d-4e15-82a4-5bca40f65a7a", title: "Reviews are late", severity: "SEV2", status: "DECLARED", declared_at: "2026-12-15T11:35:00Z" }] });
  fake.ops.services.mockResolvedValue({ version: "1", services: [{ service_id: "verify-api", name: "Verify API" }, { service_id: "authentication", name: "Authentication" }] });
  fake.regulatory.countryOpenings.mockResolvedValue({ cells: [{ cell_id: "uk-1", region: "london", country: "GB" }, { cell_id: "eu-de-1", region: "frankfurt", country: "DE" }] });
}

describe("Trust Center forms use choices", () => {
  it("picks the incident for an advisory from the registry instead of asking for its id", async () => {
    stub();
    mount(<Advisories />);
    await waitFor(() => expect(fake.ops.incidents).toHaveBeenCalled());
    expect(screen.getByText("Incident")).toBeTruthy();
    expect(screen.queryByText("Incident id")).toBeNull();
  });

  it("picks the service, cell and month for a figure", async () => {
    stub();
    mount(<RecordFigure />);
    await waitFor(() => expect(fake.regulatory.countryOpenings).toHaveBeenCalled());
    for (const label of ["Service", "Region", "Window"]) expect(screen.getAllByText(label).length).toBeGreaterThan(0);
    expect(screen.getByText("A whole month that has finished.")).toBeTruthy();
  });

  it("ticks the products and countries for evidence from the cell's lists", async () => {
    stub();
    mount(<RecordEvidence />);
    await waitFor(() => expect(screen.getByText("Verify API")).toBeTruthy());
    expect(screen.getByText("Authentication")).toBeTruthy();
    await waitFor(() => expect(screen.getByText("GB")).toBeTruthy());
    expect(screen.getByText("DE")).toBeTruthy();
    expect(screen.getByText("Scheme")).toBeTruthy();
  });
});
