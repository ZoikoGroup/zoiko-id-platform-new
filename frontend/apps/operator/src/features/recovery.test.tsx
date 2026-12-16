// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

const calls: unknown[][] = [];
vi.mock("@/lib/op", () => ({
  ApiErrorView: () => null,
  QueryView: () => null,
  useCellQuery: () => ({
    data: {
      companies: [{ tenant_id: "t-1", workspace: "tesco-plc", name: "TESCO PLC" }],
      servers: [{ cell_id: "uk-1", name: "United Kingdom (London)" }],
    },
  }),
  useCellMutation: (fn: (api: unknown) => unknown) => ({
    isPending: false,
    error: null,
    mutate: () => fn({ platform: { declare: (...a: unknown[]) => calls.push(a), restore: (...a: unknown[]) => calls.push(a) } }),
  }),
}));

import { Declare } from "./recovery";

afterEach(cleanup);

describe("starting a recovery", () => {
  it("needs a company picked by name and a server picked from the list", async () => {
    const user = userEvent.setup();
    render(<Declare onClose={() => {}} onDeclared={() => {}} />);
    const start = screen.getByRole("button", { name: "Start" });
    expect(start.hasAttribute("disabled")).toBe(true);
    await user.type(screen.getByRole("textbox"), "tes");
    await user.click(screen.getByText("TESCO PLC"));
    expect(start.hasAttribute("disabled")).toBe(true);
    await user.click(screen.getByText("United Kingdom (London)"));
    await user.click(start);
    expect(calls).toEqual([["FAILOVER", "t-1", "uk-1"]]);
  });
});
