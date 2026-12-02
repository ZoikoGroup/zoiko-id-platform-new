import type { ProvisioningHealth, ProvisioningSourceItem } from "@zoiko/api-client";
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

const sources: ProvisioningSourceItem[] = [
  {
    source_id: "src-1",
    client_id: "okta-scim-client",
    display_name: "Okta Workforce",
    status: "ACTIVE",
    last_request_at: "2026-12-02T11:28:00Z",
  },
  {
    source_id: "src-2",
    client_id: "workday-scim-client",
    display_name: "Workday HRIS",
    status: "SUSPENDED",
    last_request_at: "2026-12-02T10:59:00Z",
  },
];

const health: ProvisioningHealth = {
  accepted: 12,
  pending_propagation: 2,
  unresolved_drift: 1,
  revocation_overdue: 0,
  as_of: "2026-12-02T11:30:00Z",
  inbound_only: true,
};

vi.mock("@/lib/cell", () => ({
  useCellQuery: (key: unknown[]) => {
    if (key.includes("sources")) {
      return { data: { items: sources }, isPending: false, isError: false, error: null };
    }
    if (key.includes("health")) {
      return { data: health, isPending: false, isError: false, error: null };
    }
    if (key.includes("directory-syncs")) {
      return { data: { items: [] }, isPending: false, isError: false, error: null };
    }
    if (key[0] === "tenant" && key[1] === "me") {
      return {
        data: { tenant_id: "t-1", display_name: "TESCO PLC", deployment_mode: "SINGLE_TENANT", home_cell_id: "local-1" },
        isPending: false,
        isError: false,
        error: null,
      };
    }
    return { data: { items: [] }, isPending: false, isError: false, error: null };
  },
  useCellMutation: () => ({ isPending: false, error: null, data: undefined, mutate: vi.fn(), reset: vi.fn() }),
  QueryView: <T,>({
    query,
    children,
  }: {
    query: { data?: T };
    children: (data: T) => ReactNode;
  }) => (query.data ? <>{children(query.data)}</> : null),
  ApiErrorView: ({ error }: { error: Error }) => <div role="alert">{error.message}</div>,
}));

import { ProvisioningPage } from "./provisioning-page";

afterEach(cleanup);

describe("ProvisioningPage", () => {
  it("renders redesigned Provisioning (SCIM) header, real connections table, 4 lifecycle health metrics, and SCIM warning", () => {
    render(<ProvisioningPage />);

    expect(screen.getByRole("heading", { level: 1, name: "Provisioning (SCIM)" })).toBeTruthy();
    expect(screen.getByText("Region: local-1")).toBeTruthy();

    for (const label of ["Overview", "Connections", "Activity", "Reconciliation"]) {
      expect(screen.getByRole("tab", { name: label })).toBeTruthy();
    }

    expect(screen.getByRole("heading", { level: 2, name: "Connections" })).toBeTruthy();
    expect(screen.getByText("Connections 2 · Healthy 1 · Attention 1")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Add connection" })).toBeTruthy();

    expect(screen.getByText("Okta Workforce")).toBeTruthy();
    expect(screen.getByText("Workday HRIS")).toBeTruthy();
    expect(screen.getAllByText("Inbound").length).toBe(2);
    expect(screen.getByText("Active")).toBeTruthy();
    expect(screen.getByText("Quarantined")).toBeTruthy();
    expect(screen.getByText("Inbound only; outbound is not enabled")).toBeTruthy();

    expect(screen.getByRole("heading", { level: 2, name: "Lifecycle health" })).toBeTruthy();
    expect(screen.getByText("Accepted")).toBeTruthy();
    expect(screen.getByText("12")).toBeTruthy();
    expect(screen.getByText("Pending propagation")).toBeTruthy();
    expect(screen.getByText("2")).toBeTruthy();
    expect(screen.getByText("Unresolved drift")).toBeTruthy();
    expect(screen.getByText("1")).toBeTruthy();
    expect(screen.getByText("Revocation overdue")).toBeTruthy();
    expect(screen.getByText("0")).toBeTruthy();

    expect(screen.getByRole("button", { name: "View activity" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reconcile" })).toBeTruthy();
    expect(screen.getByText("SCIM IS NOT AUTHORITY")).toBeTruthy();

    // Confirm zero synthetic Figma copy remains
    expect(screen.queryByText(/Directory A|Directory B|demo-us|synthetic/i)).toBeNull();
  });
});
