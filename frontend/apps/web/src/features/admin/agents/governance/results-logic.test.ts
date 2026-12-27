import { describe, expect, it } from "vitest";

import { runResult } from "./results-logic";

describe("how an agent run ended", () => {
  it("says approved, left for a person, or why it was not done", () => {
    expect(runResult({ tool_id: "invoices.approve", outcome: "EXECUTED", result: "bill:1" }).words).toBe("Bill approved");
    expect(runResult({ tool_id: "purchases.approve", outcome: "FAILED", result: "SENT_TO_PEOPLE" })).toMatchObject({ words: "Left for a person to decide", tone: "warn" });
    expect(runResult({ tool_id: "invoices.approve", outcome: "FAILED", result: "BILL_NOT_PENDING" }).words).toBe("Not done: bill not pending");
  });
});
