import type { AgentItem, BlueprintRelease, BuildItem, ToolItem, WorkloadBindingView } from "@zoiko/api-client";
import { describe, expect, it } from "vitest";

import { blueprintIdFor, buildNameFor, clientNameFor, kindCanUse, nextBatch, platformRuns, nextVersion, ownAgent, ownBuild, ownRelease, planCreateSteps, planFromQuery, planToQuery, stepToShow, suggestedAudience } from "./create-agent-logic";

const ME = "00000000-0000-4000-8000-000000000001";
const COLLEAGUE = "00000000-0000-4000-8000-000000000002";
const plan = { name: "Mandates agent", tools: ["read_mandate_metadata"], kind: "api" as const };
const imagePlan = { ...plan, kind: "image" as const };

function key(over: Partial<BuildItem> = {}): BuildItem {
  return {
    build_id: "b-own",
    name: clientNameFor(plan.name),
    artifact_digest: "sha256:" + "a".repeat(64),
    source_ref: null,
    provenance_ref: null,
    registered_by: ME,
    review_status: "APPROVED",
    approved_by: COLLEAGUE,
    registered_at: "2026-12-08T08:00:00Z",
    approved_at: "2026-12-08T08:01:00Z",
    revoked_at: null,
    revoke_reason: null,
    kind: "API_CLIENT",
    client_descriptor: { kind: "API_CLIENT", client_id: "zid-api-own", thumbprints: [], audiences: ["http://localhost:8000"] },
    ...over,
  };
}
const shared = key({ build_id: "b-old", name: "manadtes agent", artifact_digest: "sha256:" + "6".repeat(64), registered_at: "2026-12-08T07:00:00Z", client_descriptor: { kind: "API_CLIENT", client_id: "zid-api-shared", thumbprints: [], audiences: ["https://localhost:8000"] } });

function release(over: Partial<BlueprintRelease> = {}): BlueprintRelease {
  return { blueprint_id: "mandates-agent", version: "1.0.0", artifact_digest: key().artifact_digest, tool_manifest_digest: "sha256:" + "b".repeat(64), publisher_principal_id: ME, review_status: "APPROVED", effective_at: null, ...over };
}
function agent(over: Partial<AgentItem> = {}): AgentItem {
  return { agent_principal_id: "ag-1", agent_name: plan.name, blueprint_id: "mandates-agent", blueprint_version: "1.0.0", status: "DRAFT", sponsor_principal_id: ME, operator_principal_id: ME, publisher_principal_id: ME, allowed_tools: plan.tools, model_provider: "", security_revision: 1, max_subagent_depth: 0, parent_agent_id: null, ...over } as AgentItem;
}
const tool = { tool_id: "read_mandate_metadata", version: "1.0.0", status: "ACTIVE", side_effect: "NONE", default_risk_class: 1 } as ToolItem;

describe("the guided Create agent page", () => {
  it("makes a valid blueprint id from any name, and never an empty one", () => {
    expect(blueprintIdFor("Mandates agent")).toBe("mandates-agent");
    expect(blueprintIdFor("  Invoice Reader v2! ")).toBe("invoice-reader-v2");
    expect(blueprintIdFor("x")).toBe("");
  });

  it("keeps the plan in the page address so a colleague's link opens the same agent", () => {
    expect(planFromQuery("Mandates agent", "read_mandate_metadata,read_mandate_metadata")).toEqual(plan);
    expect(planFromQuery("Mandates agent", "")).toBeNull();
    const q = new URLSearchParams(planToQuery(plan));
    expect(planFromQuery(q.get("name"), q.get("tools"))).toEqual(plan);
  });

  it("uses only the agent's OWN key, never another agent's key that happens to be approved", () => {
    expect(ownBuild([shared], plan)).toBeNull();
    expect(ownBuild([shared, key()], plan)?.build_id).toBe("b-own");
    expect(ownBuild([key({ review_status: "REVOKED" })], plan)).toBeNull();
  });

  it("never takes a release of the same name that runs another key (the mistake that made agents share one sign-in)", () => {
    const onShared = release({ version: "1.0.0", artifact_digest: shared.artifact_digest });
    expect(ownRelease([onShared], plan, key())).toBeUndefined();
    const own = release({ version: "1.0.1" });
    expect(ownRelease([onShared, own], plan, key())?.version).toBe("1.0.1");
    expect(nextVersion([onShared, own], "mandates-agent")).toBe("1.0.2");
    expect(ownAgent([agent({ blueprint_version: "1.0.0" })], own)).toBeUndefined();
    expect(ownAgent([agent({ blueprint_version: "1.0.1" })], own)?.agent_principal_id).toBe("ag-1");
  });

  it("suggests the address the last approved key calls", () => {
    expect(suggestedAudience([shared, key()])).toBe("http://localhost:8000");
    expect(suggestedAudience([])).toBe("");
  });

  it("walks the steps in order and hands each approval to a colleague", () => {
    const base = { me: ME, tools: [tool], releases: [] as BlueprintRelease[], agents: [] as AgentItem[] };
    expect(stepToShow(planCreateSteps({ ...base, plan: null, builds: [] }))?.id).toBe("plan");
    expect(stepToShow(planCreateSteps({ ...base, plan, builds: [shared] }))?.id).toBe("build");
    const draftKey = key({ review_status: "DRAFT", approved_by: null });
    const mine = planCreateSteps({ ...base, plan, builds: [draftKey] });
    expect(mine.find((s) => s.id === "build_approval")?.state).toBe("waiting");
    expect(planCreateSteps({ ...base, me: COLLEAGUE, plan, builds: [draftKey] }).find((s) => s.id === "build_approval")?.state).toBe("you");
    expect(stepToShow(planCreateSteps({ ...base, plan, builds: [key()] }))?.id).toBe("release");
    const draftRelease = release({ review_status: "DRAFT" });
    expect(planCreateSteps({ ...base, plan, builds: [key()], releases: [draftRelease] }).find((s) => s.id === "release_approval")?.state).toBe("waiting");
    expect(stepToShow(planCreateSteps({ ...base, plan, builds: [key()], releases: [release()] }))?.id).toBe("agent");
    expect(stepToShow(planCreateSteps({ ...base, plan, builds: [key()], releases: [release()], agents: [agent()] }))?.id).toBe("binding");
  });

  it("is finished only when the agent made from its own release is active", () => {
    const steps = planCreateSteps({
      me: ME,
      plan,
      tools: [tool],
      builds: [key()],
      releases: [release()],
      agents: [agent({ status: "ACTIVE" })],
      binding: { agent_id: "ag-1", bound: true, binding: { binding_id: "x", status: "ACTIVE", client_id: "zid-api-own", descriptor_digest: "", thumbprints: [], audiences: [], valid_to: "", created_at: "", revoke_reason: null } },
      detail: { readiness: { attestations: { SECURITY_REVIEW: {}, KILL_PATH_TESTED: {}, SHORT_LIVED_CREDENTIALS: {}, OBSERVABILITY: {} } } } as never,
    });
    expect(steps.every((s) => s.state === "done")).toBe(true);
    expect(stepToShow(steps)).toBeUndefined();
  });

  it("keeps how the agent runs in the page address, and an old link without it is an API agent", () => {
    const q = new URLSearchParams(planToQuery(imagePlan));
    expect(q.get("kind")).toBe("image");
    expect(planFromQuery(q.get("name"), q.get("tools"), q.get("kind"))).toEqual(imagePlan);
    expect(planFromQuery("Mandates agent", "read_mandate_metadata", null)?.kind).toBe("api");
  });

  it("an image agent uses its own image build, never a key and never another agent's image", () => {
    const image = key({ build_id: "b-img", kind: "IMAGE", name: buildNameFor(imagePlan), client_descriptor: null, artifact_digest: "sha256:" + "c".repeat(64) });
    const otherImage = key({ build_id: "b-other", kind: "IMAGE", name: "invoice bot", client_descriptor: null });
    expect(buildNameFor(imagePlan)).toBe("Mandates agent image");
    expect(ownBuild([key(), otherImage], imagePlan)).toBeNull();
    expect(ownBuild([key(), otherImage, image], imagePlan)?.build_id).toBe("b-img");
    expect(ownBuild([image], plan)).toBeNull();
  });

  it("an image agent is connected by a workload binding, not an API key", () => {
    const image = key({ build_id: "b-img", kind: "IMAGE", name: buildNameFor(imagePlan), client_descriptor: null });
    const base = { me: ME, plan: imagePlan, tools: [tool], builds: [image], releases: [release({ artifact_digest: image.artifact_digest })], agents: [agent()] };
    const unbound = planCreateSteps(base);
    expect(stepToShow(unbound)?.id).toBe("binding");
    expect(unbound.find((s) => s.id === "binding")?.right).toBe("machine.workload.manage");
    expect(unbound.find((s) => s.id === "build")?.title).toBe("Register the image the agent runs");
    const wl = (over: Partial<WorkloadBindingView>): WorkloadBindingView => ({
      binding_id: "w1",
      spiffe_id: "spiffe://zid.local/t/x/ns/agents/sa/mandates-agent",
      logical_principal_id: "ag-1",
      environment_id: "prod",
      artifact_digest: image.artifact_digest,
      attestation_required: 2,
      status: "ACTIVE",
      security_revision: 1,
      valid_from: "",
      valid_to: "",
      ...over,
    });
    expect(planCreateSteps({ ...base, workloads: [wl({ status: "REVOKED" })] }).find((s) => s.id === "binding")?.state).toBe("you");
    expect(planCreateSteps({ ...base, workloads: [wl({ logical_principal_id: "someone-else" })] }).find((s) => s.id === "binding")?.state).toBe("you");
    expect(planCreateSteps({ ...base, workloads: [wl({})] }).find((s) => s.id === "binding")?.state).toBe("done");
  });

  describe("one press per visit", () => {
    const base = { tools: [tool], releases: [] as BlueprintRelease[], agents: [] as AgentItem[], enforced: false };
    const draftKey = key({ review_status: "DRAFT", approved_by: null });
    const allGates = { SECURITY_REVIEW: {}, KILL_PATH_TESTED: {}, SHORT_LIVED_CREDENTIALS: {}, OBSERVABILITY: {} };
    const detail = (att: Record<string, object>) => ({ readiness: { attestations: att } }) as never;
    const boundApi = { agent_id: "ag-1", bound: true, binding: { binding_id: "x", status: "ACTIVE", client_id: "c", descriptor_digest: "", thumbprints: [], audiences: [], valid_to: "", created_at: "", revoke_reason: null } } as never;

    it("first registers the software, alone (it opens its own dialog)", () => {
      expect(nextBatch({ ...base, me: ME, plan, builds: [] }).ops).toEqual(["register"]);
    });

    it("where releases may run unapproved software, the creator sets everything up in one press and the colleague finishes in one press", () => {
      const creator = nextBatch({ ...base, me: ME, plan, builds: [draftKey] });
      expect(creator.role).toBe("creator");
      expect(creator.ops).toEqual(["create_release", "create_agent", "attest", "submit"]);
      expect(creator.gates).not.toContain("SECURITY_REVIEW");
      // After that press: release drafted by ME, agent pending, three gates confirmed.
      const after = { ...base, plan, builds: [draftKey], releases: [release({ review_status: "DRAFT" })], agents: [agent({ status: "PENDING_APPROVAL" })], detail: detail({ KILL_PATH_TESTED: {}, SHORT_LIVED_CREDENTIALS: {}, OBSERVABILITY: {} }) };
      expect(nextBatch({ ...after, me: ME }).ops).toEqual([]);
      const colleague = nextBatch({ ...after, me: COLLEAGUE });
      expect(colleague.role).toBe("approver");
      expect(colleague.ops).toEqual(["approve_build", "approve_release", "bind", "attest", "activate"]);
      expect(colleague.gates).toEqual(["SECURITY_REVIEW"]);
    });

    it("where releases must run approved software, the colleague approves it first, then each side presses once more (three presses after registering)", () => {
      const enforced = { ...base, enforced: true };
      expect(nextBatch({ ...enforced, me: ME, plan, builds: [draftKey] }).ops).toEqual([]);
      expect(nextBatch({ ...enforced, me: COLLEAGUE, plan, builds: [draftKey] }).ops).toEqual(["approve_build"]);
      expect(nextBatch({ ...enforced, me: ME, plan, builds: [key()] }).ops).toEqual(["create_release", "create_agent", "bind", "attest", "submit"]);
      const after = { ...enforced, plan, builds: [key()], releases: [release({ review_status: "DRAFT" })], agents: [agent({ status: "PENDING_APPROVAL" })], detail: detail({ KILL_PATH_TESTED: {}, SHORT_LIVED_CREDENTIALS: {}, OBSERVABILITY: {} }) };
      expect(nextBatch({ ...after, me: ME, binding: boundApi }).ops).toEqual([]);
      expect(nextBatch({ ...after, me: COLLEAGUE, binding: boundApi }).ops).toEqual(["approve_release", "attest", "activate"]);
    });

    it("never lets the colleague draft the description (they would become its publisher) or switch on an agent they answer for", () => {
      expect(nextBatch({ ...base, me: COLLEAGUE, plan, builds: [key()] }).ops).toEqual([]);
      const sponsoredByColleague = agent({ status: "PENDING_APPROVAL", sponsor_principal_id: COLLEAGUE });
      const b = nextBatch({ ...base, me: COLLEAGUE, plan, builds: [key()], releases: [release()], agents: [sponsoredByColleague], binding: boundApi, detail: detail({ KILL_PATH_TESTED: {}, SHORT_LIVED_CREDENTIALS: {}, OBSERVABILITY: {} }) });
      expect(b.ops).not.toContain("activate");
      expect(b.gates).not.toContain("SECURITY_REVIEW");
    });

    it("has nothing left to press once the agent is active", () => {
      const done = { ...base, plan, builds: [key()], releases: [release()], agents: [agent({ status: "ACTIVE" })], binding: boundApi, detail: detail(allGates) };
      expect(nextBatch({ ...done, me: ME }).ops).toEqual([]);
      expect(nextBatch({ ...done, me: COLLEAGUE }).ops).toEqual([]);
    });
  });

  it("never lets a key-signed agent hold a tool above risk 1 that it would call itself (its key proof clears risk 1 only)", () => {
    const risky = { ...tool, tool_id: "payments.release", side_effect: "EXTERNAL_TRANSACTION", default_risk_class: 3 } as ToolItem;
    expect(kindCanUse("api", tool)).toBe(true);
    expect(kindCanUse("api", risky)).toBe(false);
    expect(kindCanUse("image", risky)).toBe(true);
  });

  it("lets any agent hold the platform's own tools at any risk: a person starts them from Run a tool, like the access readiness agent", () => {
    const invoices = { ...tool, tool_id: "invoices.approve", side_effect: "REVERSIBLE", default_risk_class: 2 } as ToolItem;
    const purchases = { ...tool, tool_id: "purchases.create", side_effect: "EXTERNAL_TRANSACTION", default_risk_class: 3 } as ToolItem;
    expect(platformRuns(invoices)).toBe(true);
    expect(kindCanUse("api", invoices)).toBe(true);
    expect(kindCanUse("api", purchases)).toBe(true);
  });
});
