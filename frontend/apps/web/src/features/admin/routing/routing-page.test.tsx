import type { RoutingCapability, RoutingCoverage } from "@zoiko/api-client";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

const capabilities: RoutingCapability[] = [
  {
    provider_id: "veriff-nfc",
    method: "NFC_CHIP",
    version: 1,
    state: "APPROVED",
    manifest_digest: "d1",
    product: "idv",
    countries: ["GB", "IE"],
    channels: ["ios", "android"],
    regions: ["uk", "eu"],
    assurance: 3,
    qualified_until: "2029-06-01T00:00:00Z",
    contract_until: "2029-06-01T00:00:00Z",
    legal_determination_ref: "LD-100",
    proposed_by: "ops-1",
    approved_by: "ops-2",
    reason: null,
    observed: { measured: true },
    health: "UP",
  },
  {
    provider_id: "onfido-doc",
    method: "DOCUMENT_FACE",
    version: 2,
    state: "SUSPENDED",
    manifest_digest: "d2",
    product: "idv",
    countries: ["DE"],
    channels: ["web"],
    regions: ["eu"],
    assurance: 2,
    qualified_until: "2029-06-01T00:00:00Z",
    contract_until: "2029-06-01T00:00:00Z",
    legal_determination_ref: "LD-200",
    proposed_by: "ops-1",
    approved_by: null,
    reason: "Awaiting re-qualification",
    observed: { measured: true },
    health: "UP",
  },
  {
    provider_id: "registry-data",
    method: "REGISTRY",
    version: 1,
    state: "UNDER_REVIEW",
    manifest_digest: "d3",
    product: "kyc",
    countries: ["FR"],
    channels: ["web"],
    regions: ["eu"],
    assurance: 2,
    qualified_until: null,
    contract_until: null,
    legal_determination_ref: null,
    proposed_by: "ops-1",
    approved_by: null,
    reason: null,
    observed: null,
    health: "UNKNOWN",
  },
];

const coverage: RoutingCoverage = {
  as_of: "2026-12-01T14:30:00Z",
  method: null,
  unknown_cells: 2,
  tiers: {
    ENABLED: { countries: 2, specimens: 8 },
    QUALIFIED: { countries: 1, specimens: 3 },
  },
};

vi.mock("@/lib/cell", () => ({
  useCellQuery: (key: unknown[]) => {
    if (key.includes("capabilities")) {
      return { data: { items: capabilities }, isPending: false, isError: false, error: null };
    }
    if (key.includes("coverage")) {
      return { data: coverage, isPending: false, isError: false, error: null };
    }
    return { data: { items: [] }, isPending: false, isError: false, error: null };
  },
  useCellMutation: () => ({ isPending: false, error: null, data: undefined, mutate: vi.fn() }),
  QueryView: <T,>({
    query,
    children,
  }: {
    query: { data?: T };
    children: (data: T) => ReactNode;
  }) => (query.data ? <>{children(query.data)}</> : null),
  ApiErrorView: ({ error }: { error: Error }) => <div role="alert">{error.message}</div>,
}));

import { RoutingPage } from "./routing-page";

afterEach(cleanup);

describe("RoutingPage", () => {
  it("renders redesigned Coverage & Routing header, real capability matrix, Filters selects inside TabPanel, tier summary, and snapshot bar", () => {
    render(<RoutingPage />);

    expect(screen.getByRole("heading", { level: 1, name: "Coverage & Routing" })).toBeTruthy();
    expect(screen.getByText("SAFETY FLOOR")).toBeTruthy();

    for (const label of ["Coverage", "Providers & data paths", "Simulation", "Trace & recovery", "Releases", "Claims & cost"]) {
      expect(screen.getByRole("tab", { name: label })).toBeTruthy();
    }

    expect(screen.getByRole("heading", { level: 2, name: "Market coverage matrix" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Export" })).toBeTruthy();
    expect(screen.getByPlaceholderText("Search market, provider, method or product")).toBeTruthy();

    expect(screen.getByText("GB, IE")).toBeTruthy();
    expect(screen.getByText("veriff-nfc")).toBeTruthy();
    expect(screen.getByText("Eligible")).toBeTruthy();
    expect(screen.getByText("Healthy")).toBeTruthy();
    expect(screen.getByText("Blocked")).toBeTruthy();
    expect(screen.getByText("Unknown")).toBeTruthy();
    expect(screen.getAllByText("Not enabled").length).toBe(2);

    expect(screen.getByText("Eligible: 1 · Blocked: 1 · Unknown: 1")).toBeTruthy();
    expect(screen.getByText("3 capabilities")).toBeTruthy();

    // Expanding Filters renders @zoiko/ui Select components cleanly inside TabPanel
    fireEvent.click(screen.getByRole("button", { name: "Filters" }));
    expect(screen.getAllByText("All methods").length).toBeGreaterThan(0);
    expect(screen.getAllByText("All eligibility states").length).toBeGreaterThan(0);

    expect(screen.getByRole("heading", { level: 2, name: "Coverage by tier" })).toBeTruthy();
    expect(screen.getByText(/SNAPSHOT/)).toBeTruthy();
    expect(screen.getByText(/2 unknown cells\./)).toBeTruthy();

    // Confirm zero synthetic Figma copy remains
    expect(screen.queryByText(/Market A|illustrative cells|synthetic/i)).toBeNull();
  });
});
