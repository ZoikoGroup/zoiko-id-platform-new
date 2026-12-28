import type { AgentItem, BlueprintRelease, BuildItem, Mandate, ToolItem } from "@zoiko/api-client";
import { describe, expect, it } from "vitest";

import { executorScope, prefillFor } from "./executor-scope";
import { agentKind, coverage, mandateProblems, needsMandate, resourceFor, toolRows } from "./tool-coverage";

const D = (c: string) => `sha256:${c.repeat(64)}`;
const tool = (tool_id: string, canonical_action: string, over: Partial<ToolItem> = {}): ToolItem =>
  ({ tool_id, canonical_action, side_effect: "NONE", default_risk_class: 1, status: "ACTIVE", version: "1.0.0", requires_mandate: false, requires_human_approval: false, ...over }) as ToolItem;
const READ = tool("read_mandate_metadata", "mandate.metadata.read");
const STATUS = tool("read_agent_identity_status", "workload_identity.status.read");
const INVOICE = tool("invoices.approve", "invoice.approve", { side_effect: "REVERSIBLE", default_risk_class: 2 });
const PURCHASE = tool("purchases.create", "purchase.create", { side_effect: "EXTERNAL_TRANSACTION", default_risk_class: 3, requires_mandate: true });
const TOOLS = [READ, STATUS, INVOICE, PURCHASE];

const agent = (id: string, name: string, bp: string, allowed_tools: string[]) =>
  ({ agent_principal_id: id, agent_name: name, blueprint_id: bp, blueprint_version: "1.0.0", status: "ACTIVE", allowed_tools }) as AgentItem;
const build = (digest: string, kind: "API_CLIENT" | "IMAGE") => ({ artifact_digest: digest, kind }) as BuildItem;
const release = (bp: string, digest: string) => ({ blueprint_id: bp, version: "1.0.0", artifact_digest: digest }) as BlueprintRelease;
const BUILDS = [build(D("a"), "API_CLIENT"), build(D("b"), "IMAGE")];
const RELEASES = [release("reader", D("a")), release("invoicer-key", D("a")), release("buyer", D("b"))];
const reader = agent("a-reader", "agents_reader", "reader", ["read_mandate_metadata"]);
const keyInvoicer = agent("a-key", "invoice_agent", "invoicer-key", ["invoices.approve"]);
const buyer = agent("a-buyer", "buyer", "buyer", ["purchases.create", "read_agent_identity_status"]);
const mandate = (over: Partial<Mandate>): Mandate =>
  ({ mandate_id: "m-0000001", status: "ACTIVE", executor_principal_id: "a-buyer", allowed_actions: ["purchase.create"], tools: ["purchases.create"], resource_scopes: ["purchase:*"], ...over }) as Mandate;

describe("what each agent can do with each of its tools", () => {
  it("knows how an agent runs from the software its release names", () => {
    expect(agentKind(reader, BUILDS, RELEASES)).toBe("api");
    expect(agentKind(buyer, BUILDS, RELEASES)).toBe("image");
    expect(agentKind(agent("x", "x", "missing", []), BUILDS, RELEASES)).toBe("unknown");
  });

  it("a risk 1 read tool works on the agent's own account with no mandate", () => {
    const c = coverage(reader, READ, "api", []);
    expect(c.state).toBe("ready");
    expect(c.offerMandate).toBe(true); // only if it should act for someone
  });

  it("a key-signed agent can never use a risk 2 tool it would call itself, mandate or not", () => {
    const PAY = tool("payments.release", "payment.release", { side_effect: "REVERSIBLE", default_risk_class: 2 });
    const payer = agent("a-key", "payer", "invoicer-key", ["payments.release"]);
    const withMandate = [mandate({ executor_principal_id: "a-key", allowed_actions: ["payment.release"], tools: ["payments.release"] })];
    expect(coverage(payer, PAY, "api", withMandate).state).toBe("cannot_run");
    expect(coverage(payer, PAY, "image", []).state).toBe("ready");
  });

  it("the platform's own risk 2 and 3 tools work for a key-signed agent, started from Run a tool (the invoice_agent case)", () => {
    const c = coverage(keyInvoicer, INVOICE, "api", []);
    expect(c.state).toBe("ready");
    expect(c.text).toContain("Run a tool");
    const APPROVE = tool("purchases.approve", "purchase.approve", { side_effect: "REVERSIBLE", default_risk_class: 2, requires_mandate: true });
    const keyBuyer = agent("a-key", "buyer", "invoicer-key", ["purchases.approve"]);
    const held = mandate({ executor_principal_id: "a-key", allowed_actions: ["purchase.approve"], tools: ["purchases.approve"] });
    expect(coverage(keyBuyer, APPROVE, "api", []).state).toBe("needs_mandate");
    expect(coverage(keyBuyer, APPROVE, "api", [held]).state).toBe("ready");
    expect(mandateProblems(held, [keyBuyer], [...TOOLS, APPROVE], BUILDS, RELEASES)).toEqual([]);
  });

  it("a tool that moves money outside always needs a mandate, and an active one covering it makes it ready", () => {
    expect(needsMandate(PURCHASE)).toBe(true);
    expect(coverage(buyer, PURCHASE, "image", []).state).toBe("needs_mandate");
    expect(coverage(buyer, PURCHASE, "image", [mandate({})]).state).toBe("ready");
    expect(coverage(buyer, PURCHASE, "image", [mandate({ status: "PAUSED" })]).state).toBe("needs_mandate");
    expect(coverage(buyer, PURCHASE, "image", [mandate({ tools: ["something.else"] })]).state).toBe("needs_mandate");
  });

  it("a tool that is not switched on cannot be used at all", () => {
    expect(coverage(reader, { ...READ, status: "SUSPENDED" }, "api", []).state).toBe("tool_off");
    expect(coverage(reader, undefined, "api", []).state).toBe("tool_off");
  });

  it("lists one row per live agent and tool", () => {
    const rows = toolRows([reader, buyer, { ...keyInvoicer, status: "REVOKED" }], TOOLS, BUILDS, RELEASES, []);
    expect(rows.map((r) => `${r.agent.agent_name}:${r.toolId}:${r.coverage.state}`)).toEqual([
      "agents_reader:read_mandate_metadata:ready",
      "buyer:purchases.create:needs_mandate",
      "buyer:read_agent_identity_status:ready",
    ]);
  });
});

describe("a mandate is built for the tool and says when it cannot work", () => {
  it("names the resource each tool works on", () => {
    expect(resourceFor("mandate.metadata.read")).toBe("mandate:*");
    expect(resourceFor("workload_identity.status.read")).toBe("agent:*");
    expect(resourceFor("invoice.approve")).toBe("invoice:*");
    expect(resourceFor("report.read")).toBe("report:*");
  });

  it("fills a mandate for exactly one tool: its action, the tool and its resource", () => {
    const scope = executorScope("a-buyer", [buyer], TOOLS)!;
    expect(prefillFor(scope, "read_agent_identity_status")).toEqual({ actions: "workload_identity.status.read", tools: "read_agent_identity_status", resources: "agent:*" });
    expect(prefillFor(scope).resources.split("\n")).toEqual(["purchase:*", "agent:*"]);
    expect(prefillFor(scope, undefined, ["purchase.create"]).actions).toBe("purchase.create"); // never more than the grant allows
  });

  it("says why a mandate cannot work: actions without a tool, tools it does not hold, a risk a key cannot reach", () => {
    expect(mandateProblems(mandate({ executor_principal_id: "a-reader", allowed_actions: ["payment.release"], tools: [] }), [reader], TOOLS, BUILDS, RELEASES)).toEqual([
      "agents_reader has no tool for payment.release",
    ]);
    const PAY = tool("payments.release", "payment.release", { side_effect: "REVERSIBLE", default_risk_class: 2 });
    const payer = agent("a-key", "payer", "invoicer-key", ["payments.release"]);
    expect(mandateProblems(mandate({ executor_principal_id: "a-key", allowed_actions: ["payment.release"], tools: ["payments.release"] }), [payer], [...TOOLS, PAY], BUILDS, RELEASES)).toEqual([
      "signs in with a key, so it cannot use payments.release (risk 2)",
    ]);
    // the platform runs invoices.approve itself (started from Run a tool), so a key-signed invoice agent's mandate is fine
    expect(mandateProblems(mandate({ executor_principal_id: "a-key", allowed_actions: ["invoice.approve"], tools: ["invoices.approve"] }), [keyInvoicer], TOOLS, BUILDS, RELEASES)).toEqual([]);
    expect(mandateProblems(mandate({}), [buyer], TOOLS, BUILDS, RELEASES)).toEqual([]);
    expect(mandateProblems(mandate({ executor_principal_id: "a-person" }), [buyer], TOOLS, BUILDS, RELEASES)).toEqual([]); // not an agent: nothing to say
  });
});
