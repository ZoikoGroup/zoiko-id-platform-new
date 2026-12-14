import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { LockedButton } from "./plan-lock";

const view = vi.hoisted(() => ({ data: undefined as unknown, path: "/admin/mandates" }));
vi.mock("next/navigation", () => ({ usePathname: () => view.path }));
vi.mock("@/lib/cell", () => ({ useCellQuery: () => ({ data: view.data }) }));

const plan = (enforcement: string, available: boolean) => ({
  commercial_enforcement: enforcement,
  features: [{ feature: "advanced.agent-mandates-and-scoped-delegation", name: "Agent mandates", available, reasons: available ? [] : ["NOT_IN_PLAN"] }],
});

describe("LockedButton", () => {
  afterEach(cleanup);

  it("is an ordinary button when the plan includes the feature", () => {
    view.data = plan("enforce", true);
    render(<LockedButton>Create mandate</LockedButton>);
    expect(screen.getByRole("button", { name: "Create mandate" }).hasAttribute("disabled")).toBe(false);
  });

  it("shows the lock but still works while plan limits are only recorded", () => {
    view.data = plan("shadow", false);
    render(<LockedButton>Create mandate</LockedButton>);
    expect(screen.getByRole("button", { name: /not in your plan/ }).hasAttribute("disabled")).toBe(false);
  });

  it("is off once plan limits apply", () => {
    view.data = plan("enforce", false);
    render(<LockedButton>Create mandate</LockedButton>);
    expect(screen.getByRole("button", { name: /not in your plan/ }).hasAttribute("disabled")).toBe(true);
  });
});
