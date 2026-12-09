import type { AgentItem, ToolItem } from "@zoiko/api-client";
import { describe, expect, it } from "vitest";

import { beyondAgent, executorScope, grantAllows } from "./executor-scope";

const tool = (tool_id: string, canonical_action: string) =>
  ({ tool_id, canonical_action, side_effect: "NONE", default_risk_class: 1, status: "ACTIVE", version: "1.0.0" }) as ToolItem;
const TOOLS: ToolItem[] = [
  tool("read_mandate_metadata", "mandate.metadata.read"),
  tool("read_agent_identity_status", "workload_identity.status.read"),
  { ...tool("invoices.approve", "invoice.approve"), side_effect: "REVERSIBLE", default_risk_class: 2 } as ToolItem,
  { ...tool("old_tool", "old.action"), status: "RETIRED" } as ToolItem,
];
const agent = (id: string, name: string, allowed_tools: string[]) => ({ agent_principal_id: id, agent_name: name, allowed_tools }) as AgentItem;
const AGENTS = [agent("a-reader", "agents_reader", ["read_mandate_metadata"]), agent("a-invoice", "invoice_agent", ["invoices.approve", "old_tool"])];

describe("a mandate for an agent is built from the agent's own tools", () => {
  it("offers exactly the actions of the agent's tools, and knows a read-only agent needs no money limit", () => {
    const s = executorScope("a-reader", AGENTS, TOOLS)!;
    expect(s.actions).toEqual(["mandate.metadata.read"]);
    expect(s.tools).toEqual(["read_mandate_metadata"]);
    expect(s.readOnly).toBe(true);
  });

  it("is not read-only for a tool that changes something, and leaves out a retired tool", () => {
    const s = executorScope("a-invoice", AGENTS, TOOLS)!;
    expect(s.actions).toEqual(["invoice.approve"]);
    expect(s.readOnly).toBe(false);
    expect(s.unknownTools).toEqual(["old_tool"]);
    expect(s.tools).toEqual(["invoices.approve"]);
  });

  it("names what the agent's tools cannot do: the mandate that raised AUTHORITY_BEYOND_EXECUTOR", () => {
    const s = executorScope("a-reader", AGENTS, TOOLS)!;
    expect(beyondAgent(["payment.release", "purchase.create"], s)).toEqual(["payment.release", "purchase.create"]);
    expect(beyondAgent(["mandate.metadata.read"], s)).toEqual([]);
  });

  it("does nothing for an executor that is not one of the company's agents (a person or a service)", () => {
    expect(executorScope("someone", AGENTS, TOOLS)).toBeNull();
  });

  it("only hands over what the source grant allows", () => {
    expect(grantAllows(null, "mandate.metadata.read")).toBe(true);
    expect(grantAllows(["mandate.metadata.read"], "mandate.metadata.read")).toBe(true);
    expect(grantAllows(["payment.release"], "mandate.metadata.read")).toBe(false);
  });
});
