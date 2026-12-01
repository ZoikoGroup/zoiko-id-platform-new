import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn() }),
}));

vi.mock("next/link", () => ({
  default: ({ href, children, className }: { href: string; children: ReactNode; className?: string }) => (
    <a href={href} className={className}>
      {children}
    </a>
  ),
}));

vi.mock("./shared", () => ({
  useOrgId: () => ({ orgId: "org-1", loading: false, error: null }),
  Refusal: () => null,
}));

vi.mock("@/lib/cell", () => ({
  useCellQuery: (key: string[]) => {
    if (key[0] === "org-approvals" && key[2] !== "forms") {
      return {
        data: {
          items: [],
          next_cursor: null,
          counts: { review: 2, mine: 1, history: 3 },
        },
        isPending: false,
        isError: false,
        error: null,
      };
    }
    return { data: undefined, isPending: false, isError: false, error: null };
  },
  useCellMutation: () => ({ isPending: false, error: null, mutate: vi.fn() }),
  QueryView: <T,>({
    query,
    children,
  }: {
    query: { data?: T };
    children: (data: T) => ReactNode;
  }) => (query.data ? <>{children(query.data)}</> : null),
  ApiErrorView: ({ error }: { error: Error }) => <div role="alert">{error.message}</div>,
}));

import { InboxPage } from "./inbox-page";

afterEach(cleanup);

describe("InboxPage", () => {
  it("renders Approvals page with tabs, Filter selects inside TabPanel, and rules sidebar without crashing", () => {
    render(<InboxPage orgParam="current" />);

    expect(screen.getByRole("heading", { level: 1, name: "Approvals" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: /To review/ })).toBeTruthy();
    expect(screen.getByRole("heading", { level: 2, name: "Filter" })).toBeTruthy();
    expect(screen.getByText("Level")).toBeTruthy();
    expect(screen.getByText("State")).toBeTruthy();
    expect(screen.getByRole("heading", { level: 2, name: "How approvals work" })).toBeTruthy();
  });
});
