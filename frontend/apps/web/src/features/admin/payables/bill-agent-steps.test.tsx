// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { BillAgentSteps } from "./bill-agent-steps";
import { billAgentSteps } from "./payables-logic";

afterEach(cleanup);

const gov = { baseline: { configured: true, allowed_tools: ["invoices.approve"], allowed_regions: ["uk-1"] }, delegates: null, versions: [], requests: [] };

describe("the bill agent's step list", () => {
  it("offers the one button on the current step", () => {
    const onAsk = vi.fn();
    render(<BillAgentSteps steps={billAgentSteps({ saved: true, autoRun: true, now: 0, governance: gov })} shadow asking={false} onAsk={onAsk} />);
    screen.getByRole("heading", { name: "2 steps to go" });
    fireEvent.click(screen.getByRole("button", { name: "Give this agent permission" }));
    expect(onAsk).toHaveBeenCalledOnce();
  });
});
