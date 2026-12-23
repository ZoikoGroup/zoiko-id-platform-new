// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

const calls: unknown[][] = [];
let backups: string[] = [];
let homeReady: boolean | undefined;
let homeGaps: string[] | undefined;
vi.mock("@/lib/op", () => ({
  ApiErrorView: () => null,
  QueryView: () => null,
  useCellQuery: () => ({
    data: {
      companies: [{ tenant_id: "t-1", workspace: "tesco-plc", name: "TESCO PLC", home_cell_id: "uk-1", recovery_cells: backups }],
      servers: [{ cell_id: "uk-1", name: "United Kingdom (London)", recovery_ready: homeReady, recovery_gaps: homeGaps }, { cell_id: "eu-1-dr", name: "Ireland (Dublin)" }],
    },
  }),
  useCellMutation: (fn: (api: unknown) => unknown) => ({
    isPending: false,
    error: null,
    mutate: () => fn({ platform: { declare: (...a: unknown[]) => calls.push(a), restore: (...a: unknown[]) => calls.push(a) } }),
  }),
}));

import { Declare } from "./recovery";

afterEach(() => {
  cleanup();
  calls.length = 0;
  backups = [];
  homeReady = undefined;
  homeGaps = undefined;
});

async function pickTesco() {
  const user = userEvent.setup();
  render(<Declare onClose={() => {}} onDeclared={() => {}} />);
  await user.type(screen.getByRole("textbox"), "tes");
  await user.click(screen.getByText("TESCO PLC"));
  return user;
}

describe("starting a recovery", () => {
  it("says so when the company has no backup server, and cannot be started", async () => {
    await pickTesco();
    expect(screen.getByText("TESCO PLC has no backup server")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Start" }).hasAttribute("disabled")).toBe(true);
  });

  it("explains that the region itself has no approved backup server yet", async () => {
    homeReady = false;
    await pickTesco();
    expect(screen.getByText(/has no approved backup server yet/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Start" }).hasAttribute("disabled")).toBe(true);
  });

  it("says when the approved backup server has not been set up yet", async () => {
    homeReady = false;
    homeGaps = ["RECOVERY_CELL_NOT_PROVISIONED:uk-1-dr"];
    await pickTesco();
    expect(screen.getByText(/approved but has not been set up yet/)).toBeTruthy();
  });

  it("offers only the company's backup server, and starts with it", async () => {
    backups = ["eu-1-dr"];
    const user = await pickTesco();
    expect(screen.queryByText("uk-1")).toBeNull();
    const start = screen.getByRole("button", { name: "Start" });
    expect(start.hasAttribute("disabled")).toBe(true);
    await user.click(screen.getByText("Ireland (Dublin)"));
    await user.click(start);
    expect(calls).toEqual([["FAILOVER", "t-1", "eu-1-dr"]]);
  });
});
