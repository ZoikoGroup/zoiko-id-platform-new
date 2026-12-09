import { describe, expect, it } from "vitest";

import { agentsFor, emptyRun, mandatesFor, runBody, runProblems } from "./tool-run-logic";

const UUID_A = "11111111-2222-4333-8444-555555555555";
const UUID_B = "66666666-7777-4888-8999-000000000000";

describe("runProblems", () => {
  it("asks for what the evidence lookup needs", () => {
    expect(runProblems(emptyRun("evidence.lookup"))).toHaveLength(1);
    expect(runProblems({ ...emptyRun("evidence.lookup"), targetRef: UUID_A })).toEqual([]);
  });
  it("asks for the bill to approve and the mandate that must hold its amount", () => {
    expect(runProblems(emptyRun("invoices.approve"))).toEqual([
      "Choose the bill to approve.",
      "Choose the mandate the agent executes.",
      "Enter the person the agent acts for.",
    ]);
    const ok = { ...emptyRun("invoices.approve"), billId: UUID_A, mandateId: UUID_A, representedId: UUID_B };
    expect(runProblems(ok)).toEqual([]);
    expect(runBody(ok)).toEqual({ tool_id: "invoices.approve", arguments: { bill_id: UUID_A }, mandate_id: UUID_A, represented_principal_id: UUID_B });
  });
  it("prepares a payment batch with only the filters given, a mandate optional", () => {
    expect(runProblems(emptyRun("payments.prepare"))).toEqual([]);
    expect(runProblems({ ...emptyRun("payments.prepare"), payCurrency: "eur" })).toEqual(["The currency is three capital letters, such as INR."]);
    expect(runBody({ ...emptyRun("payments.prepare"), payCurrency: "EUR", payOn: "2026-12-20" })).toEqual({
      tool_id: "payments.prepare",
      arguments: { currency: "EUR", pay_on: "2026-12-20" },
    });
  });
  it("offers only the agent's active mandates that list the tool", () => {
    const base = { status: "ACTIVE", executor_principal_id: "a1", tools: ["invoices.approve"], valid_to: "2999-01-01T00:00:00Z" };
    const got = mandatesFor(
      [base, { ...base, status: "PAUSED" }, { ...base, executor_principal_id: "a2" }, { ...base, tools: ["purchases.create"] }, { ...base, valid_to: "2000-01-01T00:00:00Z" }],
      "a1",
      "invoices.approve",
    );
    expect(got).toEqual([base]);
  });
  it("asks for everything a purchase needs, including the mandate and the person", () => {
    expect(runProblems(emptyRun("purchases.create")).length).toBeGreaterThanOrEqual(5);
    const ok = { ...emptyRun("purchases.create"), vendor: "Acme", description: "Laptops", amount: "12000.00", mandateId: UUID_A, representedId: UUID_B };
    expect(runProblems(ok)).toEqual([]);
    expect(runProblems({ ...ok, amount: "0" })).toHaveLength(1);
    expect(runProblems({ ...ok, mandateId: "nope" })).toHaveLength(1);
  });
});

describe("runBody", () => {
  it("sends only what the chosen tool uses", () => {
    expect(runBody({ ...emptyRun("invoices.approve"), billId: UUID_A, vendor: "ignored" })).toEqual({ tool_id: "invoices.approve", arguments: { bill_id: UUID_A } });
    const purchase = runBody({ ...emptyRun("purchases.create"), vendor: " Acme ", description: "Laptops", amount: "5.00", mandateId: UUID_A, representedId: UUID_B });
    expect(purchase).toEqual({
      tool_id: "purchases.create",
      arguments: { vendor: "Acme", description: "Laptops", amount: "5.00", currency: "GBP" },
      mandate_id: UUID_A,
      represented_principal_id: UUID_B,
    });
  });
});

describe("agentsFor", () => {
  it("lists only active agents that hold the tool", () => {
    const agents = [
      { id: "a", status: "ACTIVE", allowed_tools: ["evidence.lookup"] },
      { id: "b", status: "DRAFT", allowed_tools: ["evidence.lookup"] },
      { id: "c", status: "ACTIVE", allowed_tools: ["invoices.approve"] },
    ];
    expect(agentsFor(agents, "evidence.lookup").map((a) => a.id)).toEqual(["a"]);
  });
});
