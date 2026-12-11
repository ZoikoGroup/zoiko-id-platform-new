import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

type Q = { data?: unknown; isError: boolean };
let answer: Q = { data: undefined, isError: false };

vi.mock("@/lib/cell", () => ({ useCellQuery: () => answer }));
vi.mock("next/link", () => ({ default: ({ href, children, className }: { href: string; children: React.ReactNode; className?: string }) => <a href={href} className={className}>{children}</a> }));

import { WaitingBillsCard } from "./waiting-bills";

const bill = (n: number, extra: Record<string, unknown> = {}) => ({
  bill_id: `b-${n}`,
  vendor: "Acme Supplies",
  supplier_name: "Acme Supplies Ltd",
  reference: `INV-${n}`,
  amount: "1500.00",
  currency: "GBP",
  approvals_needed: 1,
  recommended_by: null,
  ...extra,
});

afterEach(cleanup);

describe("WaitingBillsCard (CR-191)", () => {
  it("shows nothing when no bill waits, or to someone who may not read payables", () => {
    answer = { data: { bills: [] }, isError: false };
    const { container } = render(<WaitingBillsCard />);
    expect(container.innerHTML).toBe("");
    cleanup();
    answer = { data: undefined, isError: true };
    expect(render(<WaitingBillsCard />).container.innerHTML).toBe("");
  });

  it("lists up to five waiting bills, marks two-person and agent-sent ones, and links to Bills & Payments", () => {
    answer = {
      data: { bills: [bill(1, { approvals_needed: 2, recommended_by: "agent-1" }), ...[2, 3, 4, 5, 6, 7].map((n) => bill(n))] },
      isError: false,
    };
    render(<WaitingBillsCard />);
    expect(screen.getByText("Bills waiting for approval (7)")).toBeTruthy();
    expect(screen.getAllByText("Acme Supplies Ltd")).toHaveLength(5);
    expect(screen.getByText("Two people")).toBeTruthy();
    expect(screen.getByText("Agent sent it")).toBeTruthy();
    expect(screen.getByText("And 2 more in Bills & Payments.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open Bills & Payments" }).getAttribute("href")).toBe("/admin/payables");
  });
});
