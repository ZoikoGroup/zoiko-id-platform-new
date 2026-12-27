import type { GovDelegate, GovPolicy, GovRequest } from "@zoiko/api-client";
import { describe, expect, it } from "vitest";

import { billAgentPermission, billAgentPolicy, billAgentSteps } from "./payables-logic";

const NOW = Date.UTC(2026, 11, 14);
const lease = (over: object = {}) => ({ grant_id: "g", tool_id: "invoices.approve", action: "invoice.approve", resource_kind: "invoice", resource_selector: "invoice:", purpose: "bill-agent", region: "uk-1", data_class: "metadata", valid_until: "2027-01-13T00:00:00.000Z", approval_ref: "a", state: "EFFECTIVE" as const, ...over });
const version = (state: GovPolicy["state"], grants = [lease()]) => ({ policy_id: "p", state, grants, quotas: { records_per_run: 100 }, ai_enabled: false, risk_tier: "LOW" }) as unknown as GovPolicy;
const signers = [{ principal_id: "admin", slot: "SECURITY" }, { principal_id: "owner", slot: "AUTHORITY" }] as GovDelegate[];
const request = (over: object = {}) => ({ subject: "POLICY", state: "PENDING", expired: false, can_review: true, required_slots: ["SECURITY", "AUTHORITY"], open_slots: ["SECURITY"], expires_at: "2026-12-15T08:00:00Z", ...over }) as unknown as GovRequest;
const baseline = { configured: true, allowed_tools: ["invoices.approve"], allowed_regions: ["uk-1"] };

const steps = (gov: Partial<{ baseline: typeof baseline; delegates: GovDelegate[] | null; versions: GovPolicy[]; requests: GovRequest[] }> = {}, saved = true) =>
  billAgentSteps({ saved, autoRun: true, now: NOW, governance: { baseline, delegates: signers, versions: [], requests: [], ...gov } });
const at = (list: ReturnType<typeof steps>) => list.find((s) => s.state === "next")!;

describe("asking for the bill agent's permission in one press", () => {
  it("asks with exactly what the gateway will ask for, in the company's region, for thirty days", () => {
    const p = billAgentPolicy("uk-1", NOW);
    expect(p.leases).toEqual([{ tool_id: "invoices.approve", resource_kind: "invoice", resource_selector: "invoice:", purpose: "bill-agent", region: "uk-1", valid_until: "2027-01-13T00:00:00.000Z" }]);
    expect([p.region, p.ai_enabled, p.risk_tier]).toEqual(["uk-1", false, "LOW"]);
  });

  it("keeps what the live version already allows when asking again", () => {
    const live = version("ACTIVE", [lease({ tool_id: "other.tool", purpose: "other" }), lease({ valid_until: "2026-12-01T00:00:00Z" })]);
    const p = billAgentPolicy("uk-1", NOW, live);
    expect(p.leases.map((l) => l.tool_id)).toEqual(["other.tool", "invoices.approve"]);
    expect(p.quotas).toEqual({ records_per_run: 100 });
  });
});

describe("the bill agent's steps", () => {
  it("shows one next step at a time, in order", () => {
    expect(at(steps({}, false)).id).toBe("agent");
    expect(at(steps({ baseline: { ...baseline, allowed_tools: [] } })).id).toBe("baseline");
    expect(at(steps({ delegates: [signers[0]!, { ...signers[1]!, principal_id: "admin" }] })).id).toBe("signers");
    expect(at(steps()).id).toBe("ask");
    expect(at(steps()).action).toBe("ask");
    expect(steps().filter((s) => s.state === "next")).toHaveLength(1);
  });

  it("says how far the approval is and who is next", () => {
    const s = at(steps({ versions: [version("PENDING_APPROVAL")], requests: [request()] }));
    expect(s.id).toBe("approve");
    expect(s.text).toContain("1 of 2 signed. Still needed: Security. You can approve now.");
    expect(at(steps({ versions: [version("PENDING_APPROVAL")], requests: [request({ can_review: false })] })).text).toContain("Someone else needs to approve");
  });

  it("offers to ask again when the waiting request ran out, or the permission did", () => {
    expect(at(steps({ versions: [version("PENDING_APPROVAL")], requests: [request({ expired: true })] })).id).toBe("ask");
    expect(at(steps({ versions: [version("ACTIVE", [lease({ valid_until: "2026-12-01T00:00:00Z" })])] })).id).toBe("ask");
  });

  it("ends on adding a bill once the permission is live", () => {
    const list = steps({ versions: [version("ACTIVE")] });
    expect(at(list).id).toBe("bill");
    expect(list.slice(0, -1).every((s) => s.state === "done")).toBe(true);
  });

  it("keeps only the company's own steps when governance is off or unreadable", () => {
    expect(billAgentSteps({ saved: true, autoRun: false, now: NOW, governance: null }).map((s) => s.id)).toEqual(["agent", "bill"]);
  });
});

describe("renewing before the permission ends", () => {
  const ending = [version("ACTIVE", [lease({ valid_until: "2026-12-18T00:00:00Z" })])];

  it("warns in the last seven days and after the end, not before", () => {
    expect(billAgentPermission([version("ACTIVE")], NOW)?.soon).toBe(false);
    expect(billAgentPermission(ending, NOW)).toMatchObject({ soon: true, ended: false });
    expect(billAgentPermission(ending, Date.UTC(2026, 11, 19))).toMatchObject({ soon: true, ended: true });
    expect(billAgentPermission([], NOW)).toBeNull();
  });

  it("offers the renewal while the agent still works, then follows the two approvals", () => {
    const s = at(steps({ versions: ending }));
    expect([s.id, s.title, s.action]).toEqual(["ask", "Renew the permission", "ask"]);
    const waiting = at(steps({ versions: [...ending, version("PENDING_APPROVAL")], requests: [request()] }));
    expect(waiting.id).toBe("approve");
    expect(waiting.text).toContain("1 of 2 signed");
  });
});


describe("the purchase agent (CR-208)", () => {
  it("asks only to approve purchases, and ends with asking for one", async () => {
    const { PURCHASE_JOB } = await import("./payables-logic");
    expect(billAgentPolicy("uk-1", NOW, undefined, PURCHASE_JOB).leases).toMatchObject([
      { tool_id: "purchases.approve", resource_kind: "purchase", resource_selector: "purchase:", purpose: "purchase-agent" },
    ]);
    const steps = billAgentSteps({ saved: false, autoRun: false, now: NOW, governance: null, job: PURCHASE_JOB });
    expect(steps.map((s) => s.title)).toEqual(["Choose the agent and mandate", "Ask for a purchase"]);
    expect(steps[0]!.text).toContain("type the limit");
  });
});

describe("the audit verdict", () => {
  it("is the newest one in the history, or nothing", async () => {
    const { auditVerdict } = await import("./payables-logic");
    expect(auditVerdict([{ event: "APPROVED", at: "1" }])).toBeNull();
    expect(auditVerdict([{ event: "AUDIT_FLAGGED", reason: "x", at: "1" }, { event: "AUDIT_PASSED", reason: "ok", at: "2" }])).toEqual({ passed: true, text: "ok" });
  });
});
