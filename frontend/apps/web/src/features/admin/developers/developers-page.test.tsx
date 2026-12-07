import type { DevChecklist, DevRequestPage, VerifyApiApplication } from "@zoiko/api-client";
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

const apps: VerifyApiApplication[] = [
  {
    application_id: "app-sbx-1",
    name: "Tesco Onboarding Sandbox",
    environment: "SANDBOX",
    status: "ACTIVE",
    scopes: ["verifications:create", "verifications:read"],
    redirect_origins: ["https://localhost:3000"],
    allowed_workflows: [],
    default_workflow_id: null,
    branding: {},
    ip_allowlist: [],
    name_check_required: true,
    share_risk_summary: false,
    created_at: "2026-12-01T10:00:00Z",
    updated_at: "2026-12-01T10:00:00Z",
  },
];

const checklist: DevChecklist = {
  application_id: "app-sbx-1",
  environment: "SANDBOX",
  steps: [
    { step: "CREDENTIAL", title: "Create a sandbox credential", done: true, at: "2026-12-01T10:05:00Z", evidence: "cred-1" },
    { step: "TOKEN", title: "Exchange client credentials for a token", done: true, at: "2026-12-01T10:06:00Z", evidence: "tok-1" },
    { step: "SESSION", title: "Start a test verification session", done: false, at: null, evidence: null },
    { step: "ENDPOINT", title: "Save and test a webhook endpoint", done: false, at: null, evidence: null },
    { step: "WEBHOOK", title: "Confirm a signed webhook result", done: false, at: null, evidence: null },
  ],
  complete: false,
  ready: false,
  next_step: "SESSION",
  next_action: "Start a test session.",
  seconds_to_first_verified_webhook: null,
  note: "Live evidence from this sandbox application.",
};

const recentRequests: DevRequestPage = {
  items: [
    {
      method: "POST",
      route: "/v1/verify/sessions",
      status: 202,
      error_code: null,
      trace_id: "tr_8841209a",
      session_id: "sess-1",
      duration_ms: 42,
      occurred_at: "2026-12-02T05:10:00Z",
    },
    {
      method: "POST",
      route: "/oauth2/token",
      status: 401,
      error_code: "INVALID_CLIENT",
      trace_id: "tr_7720103b",
      session_id: null,
      duration_ms: 19,
      occurred_at: "2026-12-02T05:05:00Z",
    },
  ],
  next_before: null,
  note: "Requests made by your server.",
};

vi.mock("next/link", () => ({
  default: ({ href, children, className }: { href: string; children: ReactNode; className?: string }) => (
    <a href={href} className={className}>
      {children}
    </a>
  ),
}));

vi.mock("@/lib/cell", () => ({
  useCellQuery: (key: unknown[]) => {
    if (key.includes("applications")) {
      return { data: { items: apps }, isPending: false, isError: false, error: null };
    }
    if (key[0] === "tenant" && key[1] === "me") {
      return { data: { tenant_id: "t-1", display_name: "TESCO PLC", home_cell_id: "local-1" }, isPending: false, isError: false, error: null };
    }
    if (key.includes("onboarding")) {
      return { data: checklist, isPending: false, isError: false, error: null };
    }
    if (key.includes("recent-requests")) {
      return { data: recentRequests, isPending: false, isError: false, error: null };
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

import { DevelopersPage } from "./developers-page";

afterEach(cleanup);

describe("DevelopersPage", () => {
  it("renders redesigned hero, real environment/region pills, 5 tabs, Quickstart progress, recent integration activity, and sandbox warning", () => {
    render(<DevelopersPage />);

    expect(screen.getByRole("heading", { level: 1, name: "Developers" })).toBeTruthy();
    expect(screen.getByText("Environment: Sandbox")).toBeTruthy();
    expect(screen.getByText("Region: local-1")).toBeTruthy();
    expect(screen.getByText("Client: Tesco Onboarding Sandbox")).toBeTruthy();

    for (const label of ["Overview", "API & SDKs", "Sandbox", "Readiness", "Diagnostics"]) {
      expect(screen.getByRole("tab", { name: label })).toBeTruthy();
    }

    expect(screen.getByRole("heading", { level: 2, name: "Quickstart" })).toBeTruthy();
    expect(screen.getByText("Setup 2 of 5 steps")).toBeTruthy();
    expect(screen.getByText("1. Create a sandbox credential")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Continue setup" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "View client" })).toBeTruthy();

    expect(screen.getByRole("heading", { level: 2, name: "Recent integration activity" })).toBeTruthy();
    expect(screen.getByText("tr_8841209a")).toBeTruthy();
    expect(screen.getByText("202 pending")).toBeTruthy();
    expect(screen.getByText("tr_7720103b")).toBeTruthy();
    expect(screen.getByText("401 denied")).toBeTruthy();

    expect(screen.getByRole("button", { name: "Inspect" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "API reference" }).getAttribute("href")).toBe("/docs/verify-api");
    expect(screen.getByText("SANDBOX IS NOT PRODUCTION")).toBeTruthy();

    // Ensure no synthetic placeholder data is rendered
    expect(screen.queryByText(/req_demo_03|req_demo_02|demo-us|Synthetic data/i)).toBeNull();
  });
});
