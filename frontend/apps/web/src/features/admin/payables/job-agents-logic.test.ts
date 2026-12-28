import type { AgentItem, Mandate } from "@zoiko/api-client";
import { describe, expect, it } from "vitest";

import { addAgentHref, jobAgents } from "./job-agents-logic";

const TOOL = "purchases.approve";
const agent = (id: string, name: string, over: Partial<AgentItem> = {}) =>
  ({ agent_principal_id: id, agent_name: name, blueprint_id: name.toLowerCase().replace(/ /g, "-"), parent_agent_id: null, allowed_tools: [TOOL], status: "ACTIVE", ...over }) as AgentItem;
const mandateFor = (executor: string) => ({ status: "ACTIVE", executor_principal_id: executor, tools: [TOOL], valid_to: "2999-01-01T00:00:00Z" }) as unknown as Mandate;

describe("agents for one payables job", () => {
  it("lists the one in use first and says what each still needs", () => {
    const rows = jobAgents(
      [agent("a", "A"), agent("b", "B"), agent("c", "C"), agent("d", "D", { status: "DRAFT" as AgentItem["status"] }), agent("e", "E", { status: "RETIRED" }), agent("f", "F", { allowed_tools: ["invoices.approve"] })],
      TOOL,
      "b",
      [mandateFor("a"), mandateFor("b")],
    );
    expect(rows.map((r) => [r.id, r.state])).toEqual([["b", "in_use"], ["a", "ready"], ["c", "needs_mandate"], ["d", "unfinished"]]);
  });

  it("needs no mandate for the audit job", () => {
    expect(jobAgents([agent("a", "A")], TOOL, null, null)[0]!.state).toBe("ready");
  });

  it("offers a name that no agent has used, even a retired one", () => {
    const name = (agents: AgentItem[]) => new URLSearchParams(addAgentHref(agents, "Purchase approval agent", TOOL).split("?")[1]).get("name");
    expect(name([])).toBe("Purchase approval agent");
    expect(name([agent("a", "Purchase approval agent", { status: "RETIRED" }), agent("b", "Purchase approval agent 2")])).toBe("Purchase approval agent 3");
  });
});
