import type { PlatformAlert, SecurityPosture } from "@zoiko/api-client";
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

const posture: SecurityPosture = {
  privileged_mfa: { enrolled: 8, eligible: 9, service_accounts: 2 },
  telemetry: {
    current: 4,
    total: 5,
    stale_sources: [
      {
        stream_id: "str-5",
        name: "Okta SSF Receiver",
        direction: "RECEIVER",
        status: "ACTIVE",
        last_seen_at: null,
      },
    ],
  },
  as_of: "2026-12-02T12:30:00Z",
};

const alerts: PlatformAlert[] = [
  {
    alert_id: "al-1",
    severity: "CRITICAL",
    kind: "KEY_EXPIRY",
    title: "Signing key rotation due",
    body: "Primary signing key approaches expiry",
    object_type: "SECURITY",
    object_ref: "key-1",
    href: "/alerts",
    recommended_action: "Rotate signing key",
    is_task: false,
    mandatory: true,
    state: "OPEN",
    occurrences: 1,
    first_seen_at: "2026-12-02T10:00:00Z",
    last_seen_at: "2026-12-02T12:00:00Z",
    acknowledged_by: null,
    acknowledged_at: null,
    resolved_by: null,
    resolved_at: null,
  },
];

const tasks: PlatformAlert[] = [
  {
    alert_id: "al-2",
    severity: "HIGH",
    kind: "ACCESS_REVIEW",
    title: "Quarterly privileged review",
    body: "Two roles pending sign-off",
    object_type: "AUTHORITY",
    object_ref: "rev-1",
    href: "/organizations/current/approvals",
    recommended_action: "Review pending grant",
    is_task: true,
    mandatory: true,
    state: "OPEN",
    occurrences: 1,
    first_seen_at: "2026-12-02T09:00:00Z",
    last_seen_at: "2026-12-02T11:00:00Z",
    acknowledged_by: null,
    acknowledged_at: null,
    resolved_by: null,
    resolved_at: null,
  },
];

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("next/link", () => ({
  default: ({ href, children, className }: { href: string; children: ReactNode; className?: string }) => (
    <a href={href} className={className}>
      {children}
    </a>
  ),
}));

vi.mock("@/lib/cell", () => ({
  useCellQuery: (key: unknown[]) => {
    if (key[0] === "security" && key[1] === "posture") {
      return { data: posture, isPending: false, isError: false, error: null };
    }
    if (key[0] === "tenant" && key[1] === "me") {
      return {
        data: { tenant_id: "t-1", display_name: "TESCO PLC", deployment_mode: "SINGLE_TENANT", home_cell_id: "local-1" },
        isPending: false,
        isError: false,
        error: null,
      };
    }
    if (key[0] === "alerts" && key[1] === "posture-tasks") {
      return { data: { items: tasks }, isPending: false, isError: false, error: null };
    }
    if (key[0] === "alerts") {
      return { data: { items: [...alerts, ...tasks] }, isPending: false, isError: false, error: null };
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

import { EvidencePage } from "./evidence-page";

afterEach(cleanup);

describe("EvidencePage (Security & Audit)", () => {
  it("renders unified Security & Audit header, 6 tabs, live Measured controls, Priority actions, Telemetry coverage, and callouts", () => {
    render(<EvidencePage />);

    expect(screen.getByRole("heading", { level: 1, name: "Security & Audit" })).toBeTruthy();
    expect(screen.getByText("Region: local-1")).toBeTruthy();

    for (const label of ["Posture", "Incidents", "Access reviews", "Audit", "Evidence", "Settings"]) {
      expect(screen.getByRole("tab", { name: label })).toBeTruthy();
    }

    expect(screen.getByRole("heading", { level: 2, name: "Measured controls" })).toBeTruthy();
    expect(screen.getByText("Open critical")).toBeTruthy();
    expect(screen.getByText("Review due")).toBeTruthy();
    expect(screen.getByText("4/5 current")).toBeTruthy();
    expect(screen.getByText("8/9 eligible")).toBeTruthy();

    expect(screen.getByRole("heading", { level: 2, name: "Priority actions" })).toBeTruthy();
    expect(screen.getByText("Signing key rotation due")).toBeTruthy();
    expect(screen.getByText("Quarterly privileged review")).toBeTruthy();

    expect(screen.getByRole("heading", { level: 2, name: "Telemetry coverage" })).toBeTruthy();
    expect(screen.getByText("Sources current")).toBeTruthy();
    expect(screen.getByText("Okta SSF Receiver")).toBeTruthy();
    expect(screen.getByText("Missing heartbeat · last reliable time unknown")).toBeTruthy();
    expect(screen.getByText(/1 eligible principal not enrolled \(2 service accounts counted separately\)/)).toBeTruthy();

    expect(screen.getByRole("button", { name: "Review coverage" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "View audit" })).toBeTruthy();
    expect(screen.getByText("MISSING TELEMETRY IS UNKNOWN")).toBeTruthy();
    expect(screen.getByText("TENANT-SCOPED")).toBeTruthy();

    // Ensure zero synthetic placeholder strings remain
    expect(screen.queryByText(/Source S5|Incident I-07|demo-us|synthetic/i)).toBeNull();
  });
});
