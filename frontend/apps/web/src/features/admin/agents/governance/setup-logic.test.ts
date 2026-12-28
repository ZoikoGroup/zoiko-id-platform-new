import type { GovPolicy } from "@zoiko/api-client";
import { describe, expect, it } from "vitest";

import { buildLeases, rulesAllow, setupProblem, splitTools } from "./setup-logic";

const NOW = Date.parse("2026-01-01T00:00:00Z");

const grant = (tool_id: string, resource_selector: string) => ({
  grant_id: tool_id,
  tool_id,
  action: "a",
  resource_kind: "k",
  resource_selector,
  purpose: "p",
  region: "uk-1",
  data_class: "metadata",
  valid_until: "2026-03-01T00:00:00Z",
  approval_ref: "x",
  state: "EFFECTIVE" as const,
});

describe("guided governance setup", () => {
  it("fills the platform's own resource and purpose for a new tool", () => {
    expect(buildLeases(null, ["invoices.approve"], "uk-1", 30, NOW)).toEqual([
      { tool_id: "invoices.approve", resource_kind: "invoice", resource_selector: "invoice:", purpose: "bill-agent", region: "uk-1", valid_until: "2026-01-31T00:00:00.000Z" },
    ]);
  });

  it("keeps a narrower resource, drops an unticked tool and carries over tools it does not manage", () => {
    const current = { grants: [grant("invoices.approve", "invoice:42"), grant("read_mandate_metadata", "mandate:"), grant("docs.read", "doc:1")] } as unknown as GovPolicy;
    const leases = buildLeases(current, ["invoices.approve"], "uk-1", 30, NOW);
    expect(leases.map((l) => [l.tool_id, l.resource_selector])).toEqual([["docs.read", "doc:1"], ["invoices.approve", "invoice:42"]]);
  });

  it("says what is wrong with the form", () => {
    expect(setupProblem([], "uk-1", "30")).toMatch(/at least one/);
    expect(setupProblem(["x"], "*", "30")).toMatch(/region/);
    expect(setupProblem(["x"], "uk-1", "91")).toMatch(/90/);
    expect(setupProblem(["x"], "uk-1", "30")).toBeNull();
  });

  it("knows when the company rules already allow the agent", () => {
    const rules = { allowed_tools: ["a"], allowed_regions: ["uk-1"] } as never;
    expect(rulesAllow(rules, ["a"], "uk-1")).toBe(true);
    expect(rulesAllow(rules, ["a", "b"], "uk-1")).toBe(false);
    expect(rulesAllow(null, ["a"], "uk-1")).toBe(false);
    expect(splitTools(["invoices.approve", "payments.prepare"])).toEqual({ known: ["invoices.approve"], other: ["payments.prepare"] });
  });
});
