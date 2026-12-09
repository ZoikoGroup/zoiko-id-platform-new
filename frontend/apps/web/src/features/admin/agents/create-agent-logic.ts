/**
 * The guided "Create agent" page: one page, one button per step, for every kind of agent.
 *
 * An agent runs one of two ways, chosen on the first step:
 *  - "api": it signs in with its own key (an API client build), and the key is connected to the agent (an API client binding);
 *  - "image": it runs as a container image (an image build), and the running workload is bound to the agent (a workload binding), where an attestor
 *    checks the running image against the approved digest.
 *
 * Done by hand this takes a dozen steps across five tabs, and the easy mistake is to cut the agent from a release that runs another agent's software:
 * two agents then share one sign-in or one image identity. Here the person only names the agent, says how it runs and ticks its tools; the page has
 * the agent's OWN software registered under a name made from the agent's, cuts a release from exactly that software, and creates the agent from
 * exactly that release. Nothing is chosen from a list that could be the wrong one.
 *
 * Like the access readiness guide, nothing is stored: every step is worked out from what the server holds, so a second person opening the same link
 * finds their own step (approving the key, approving the release, the independent security review).
 *
 * Pure: no network, no clock.
 */

import type { AgentDetail, AgentGate, AgentItem, ApiBinding, BlueprintRelease, BuildItem, ToolItem, WorkloadBindingView } from "@zoiko/api-client";

import { GATES, GATE_PLAIN, inChain, type Step, type StepState } from "./readiness/guided-setup-logic";
import { RUNNABLE_TOOLS } from "./tool-run-logic";

export { GATES, GATE_PLAIN, type StepState } from "./readiness/guided-setup-logic";

/** The step to show first: the first one this person can do now, else the first not done (so a waiting person sees what it waits for). */
export function stepToShow<S extends { state: StepState }>(steps: S[]): S | undefined {
  return steps.find((s) => s.state === "you") ?? steps.find((s) => s.state !== "done");
}

export function progress(steps: { state: StepState }[]): { done: number; total: number } {
  return { done: steps.filter((s) => s.state === "done").length, total: steps.length };
}

export type CreateStepId = "plan" | "build" | "build_approval" | "release" | "release_approval" | "agent" | "binding" | "gates" | "activation";

/** How the agent runs: it signs in with its own key, or it runs as a container image. */
export type AgentKind = "api" | "image";

/** What the person chose on the first step. It lives in the page address, so the link can be sent to the colleague who approves. */
export type Plan = { name: string; tools: string[]; kind: AgentKind };

/** The words each kind uses for its software, so every step reads naturally for the agent being made. */
export const SOFTWARE: Record<AgentKind, { thing: string; make: string; makeWhy: string; makeDetail: string; connect: string; connectWhy: string }> = {
  api: {
    thing: "key",
    make: "Make the agent its own key",
    makeWhy: "Each agent signs in with its own key. Two agents never share one: the platform could not tell them apart.",
    makeDetail: "Your browser makes the key and saves the private half to your computer once.",
    connect: "Connect the key to the agent",
    connectWhy: "This lets the agent sign in with its key, and only while the key stays approved.",
  },
  image: {
    thing: "image",
    make: "Register the image the agent runs",
    makeWhy: "The platform records the exact image (its digest), so only that image can ever run as this agent.",
    makeDetail: "Paste the image name, for example ghcr.io/acme/invoice-bot:1.4. Its digest is looked up for you.",
    connect: "Bind the running workload to the agent",
    connectWhy: "This names the workload identity (SPIFFE ID) the container runs with, and the proof it must give that it runs the approved image.",
  },
};

const LIVE = (a: AgentItem) => a.status !== "REVOKED" && a.status !== "RETIRED";

/** The blueprint id made from the agent's name: lowercase letters, digits, dot and dash, as the registry requires. Never typed by hand. */
export function blueprintIdFor(name: string): string {
  const id = name
    .trim()
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9.]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return id.length >= 2 ? id : "";
}

/** The name the agent's own key is registered under. The page finds the key again by this name, so it is set here and not typed. */
export function clientNameFor(name: string): string {
  return `${name.trim()} key`;
}

/** The name the agent's own software (key or image) is registered under, found again by this name. */
export function buildNameFor(plan: Pick<Plan, "name" | "kind">): string {
  return plan.kind === "image" ? `${plan.name.trim()} image` : clientNameFor(plan.name);
}

/** The first free version of a blueprint: 1.0.0, then 1.0.1 and so on (a release never changes, so anything new is a new version). */
export function nextVersion(releases: BlueprintRelease[], blueprintId: string): string {
  const taken = new Set(releases.filter((r) => r.blueprint_id === blueprintId).map((r) => r.version));
  let patch = 0;
  while (taken.has(`1.0.${patch}`)) patch += 1;
  return `1.0.${patch}`;
}

/** The address the last approved key was registered to call: on a local stack http://localhost:8000. Only a suggestion; the person can change it. */
export function suggestedAudience(builds: BuildItem[]): string {
  const keys = builds
    .filter((b) => b.kind === "API_CLIENT" && b.review_status === "APPROVED")
    .sort((a, b) => b.registered_at.localeCompare(a.registered_at));
  const aud = keys[0]?.client_descriptor?.audiences?.[0];
  return aud ?? "";
}

/** The agent's own software: the newest, not revoked, build of the right kind registered under the agent's software name. */
export function ownBuild(builds: BuildItem[], plan: Plan): BuildItem | null {
  const want = buildNameFor(plan);
  const isKey = plan.kind === "api";
  return [...builds]
    .filter((b) => (b.kind === "API_CLIENT") === isKey && b.review_status !== "REVOKED" && b.name === want)
    .sort((a, b) => b.registered_at.localeCompare(a.registered_at))[0] ?? null;
}

/** The release that runs exactly this build, for this agent's blueprint. A release of the same name that runs another key is never used. */
export function ownRelease(releases: BlueprintRelease[], plan: Plan, key: BuildItem | null): BlueprintRelease | undefined {
  if (!key) return undefined;
  const bp = blueprintIdFor(plan.name);
  return releases.find((r) => r.blueprint_id === bp && r.artifact_digest === key.artifact_digest && r.review_status !== "REVOKED");
}

/** The agent cut from exactly that release. */
export function ownAgent(agents: AgentItem[], release: BlueprintRelease | undefined): AgentItem | undefined {
  if (!release) return undefined;
  return agents.find((a) => LIVE(a) && a.blueprint_id === release.blueprint_id && a.blueprint_version === release.version);
}

/** Tools an agent can be given: the active ones. Whether an API agent may hold a tool is the platform's to decide when the key is connected. */
export function pickableTools(tools: ToolItem[]): ToolItem[] {
  return tools.filter((t) => t.status === "ACTIVE");
}

/** A tool that only reads or can be undone, at a low risk class: what an API agent may hold by default. Others may be refused when the key is connected. */
export function readsOrUndoes(t: ToolItem): boolean {
  return (t.side_effect === "NONE" || t.side_effect === "REVERSIBLE") && t.default_risk_class <= 1;
}

/** The highest risk class a key-signed (API) agent can act at when IT calls the tool. Proving a key on each request is basic assurance (Z1),
 * which clears risk 1 and nothing above it, so a call the agent makes itself to a risk 2 or 3 tool is refused. */
export const API_AGENT_MAX_RISK = 1;

/** The platform's own tools. Like the access readiness agent, they run inside the platform: a person starts the agent on one task from
 * Agents > Run a tool, the person's own sign-in and authority cover the risk class, and the agent still passes every gateway and mandate
 * check under its own identity. So any agent may hold them, whatever its risk, with no container image. Same list as `RUNNABLE_TOOLS`. */
export const PLATFORM_RUN_TOOLS: ReadonlySet<string> = new Set(RUNNABLE_TOOLS.map((t) => t.id));

/** Whether the platform runs this tool itself (started from Run a tool), rather than the agent calling it. */
export function platformRuns(t: Pick<ToolItem, "tool_id">): boolean {
  return PLATFORM_RUN_TOOLS.has(t.tool_id);
}

/** Whether an agent of this kind can ever use the tool. */
export function kindCanUse(kind: AgentKind, t: ToolItem): boolean {
  return kind === "image" || platformRuns(t) || t.default_risk_class <= API_AGENT_MAX_RISK;
}

export type CreateInputs = {
  me: string;
  plan: Plan | null;
  tools: ToolItem[];
  builds: BuildItem[];
  releases: BlueprintRelease[];
  agents: AgentItem[];
  detail?: AgentDetail | null;
  /** API agents: the agent's API client binding. */
  binding?: ApiBinding | null;
  /** Image agents: the agent's workload bindings. */
  workloads?: WorkloadBindingView[];
};

/** The image agent's live workload binding, if it has one. */
export function activeWorkload(workloads: WorkloadBindingView[], agentId: string | undefined): WorkloadBindingView | undefined {
  if (!agentId) return undefined;
  return workloads.find((w) => w.logical_principal_id === agentId && w.status === "ACTIVE");
}

export type CreateStep = Omit<Step, "id"> & { id: CreateStepId };

export function planCreateSteps(i: CreateInputs): CreateStep[] {
  const plan = i.plan;
  const key = plan ? ownBuild(i.builds, plan) : null;
  const words = SOFTWARE[plan?.kind ?? "api"];
  const thing = words.thing;
  const release = plan ? ownRelease(i.releases, plan, key) : undefined;
  const agent = ownAgent(i.agents, release);
  const attested = new Set(Object.keys(i.detail?.readiness?.attestations ?? {}) as AgentGate[]);
  const gatesDone = GATES.every((g) => attested.has(g));
  const waived = inChain(agent, i.me) && Boolean(i.detail?.readiness?.independence_waiver_available);
  const mine = inChain(agent, i.me) && !waived;
  const bound = plan?.kind === "image" ? Boolean(activeWorkload(i.workloads ?? [], agent?.agent_principal_id)) : Boolean(i.binding?.bound && i.binding.binding?.status === "ACTIVE");
  const after = (what: string): Pick<CreateStep, "state" | "detail"> => ({ state: "blocked", detail: `This comes after: ${what}.` });
  const steps: CreateStep[] = [];
  const add = (s: CreateStep) => steps.push(s);

  add({
    id: "plan",
    title: "Name the agent, say how it runs and choose what it may do",
    why: "A name your team will recognise, whether it signs in with a key or runs as a container image, and the tools it may use. Everything else is worked out for you.",
    doneText: plan ? `${plan.name} (${plan.kind === "image" ? "container image" : "signs in with a key"}): ${plan.tools.length} tool${plan.tools.length === 1 ? "" : "s"}.` : undefined,
    ...(plan ? { state: "done" as const, detail: "" } : { state: "you" as const, detail: "Type a name, choose how it runs and tick its tools." }),
  });

  add({
    id: "build",
    title: words.make,
    why: words.makeWhy,
    right: "machine.build.register",
    doneText: key ? `Registered: ${key.name}.` : undefined,
    ...(key ? { state: "done" as const, detail: "" } : plan ? { state: "you" as const, detail: words.makeDetail } : after("naming the agent")),
  });

  add({
    id: "build_approval",
    title: `A second person approves the ${thing}`,
    why: `The person who registers ${thing === "key" ? "a key" : "an image"} may not approve it.`,
    right: "machine.build.manage",
    doneText: `The ${thing} is approved.`,
    ...(!key
      ? after(`registering the ${thing}`)
      : key.review_status === "APPROVED"
        ? { state: "done" as const, detail: "" }
        : key.registered_by === i.me
          ? { state: "waiting" as const, detail: `You registered this ${thing}, so a colleague approves it. Send them the link to this page.` }
          : { state: "you" as const, detail: `Check that the ${thing} "${key.name}" is the one you expect, then approve it.` }),
  });

  add({
    id: "release",
    title: "Describe the agent",
    why: `A release names the agent's ${thing} and its tools. This one is made from the ${thing} above, so it can never point at another agent's ${thing}.`,
    right: "machine.blueprint.manage",
    doneText: release ? `Release ${release.blueprint_id} ${release.version}.` : undefined,
    ...(release
      ? { state: "done" as const, detail: "" }
      : key?.review_status === "APPROVED" && plan
        ? { state: "you" as const, detail: `Creates release ${blueprintIdFor(plan.name)} ${nextVersion(i.releases, blueprintIdFor(plan.name))} from the agent's own ${thing} and its tools.` }
        : after(`approving the ${thing}`)),
  });

  add({
    id: "release_approval",
    title: "A second person approves the description",
    why: "The person who drafts a release may not approve it either.",
    right: "machine.blueprint.manage",
    doneText: "The release is approved.",
    ...(!release
      ? after("describing the agent")
      : release.review_status === "APPROVED"
        ? { state: "done" as const, detail: "" }
        : release.publisher_principal_id === i.me
          ? { state: "waiting" as const, detail: "You drafted this release, so a colleague approves it. Send them the link to this page." }
          : { state: "you" as const, detail: `Check release ${release.blueprint_id} ${release.version}, then approve it.` }),
  });

  add({
    id: "agent",
    title: "Create the agent",
    why: "This gives the agent its identity and a person who answers for it (its sponsor).",
    right: "machine.agent.manage",
    doneText: agent ? `Created: ${agent.agent_name}.` : undefined,
    ...(agent ? { state: "done" as const, detail: "" } : release?.review_status === "APPROVED" ? { state: "you" as const, detail: "Choose who answers for it, then create it." } : after("approving the description")),
  });

  add({
    id: "binding",
    title: words.connect,
    why: words.connectWhy,
    right: plan?.kind === "image" ? "machine.workload.manage" : "machine.agent.manage",
    doneText: plan?.kind === "image" ? "The workload is bound." : "The key is connected.",
    ...(bound
      ? { state: "done" as const, detail: "" }
      : agent
        ? { state: "you" as const, detail: plan?.kind === "image" ? "Choose the environment it runs in, then bind it." : "One press." }
        : after("creating the agent")),
  });

  const missing = GATES.filter((g) => !attested.has(g));
  const mineToDo = missing.filter((g) => g !== "SECURITY_REVIEW" || !mine);
  add({
    id: "gates",
    title: "Confirm the four safety checks",
    why: "A person confirms the security review, the switch-off test, short-lived credentials and monitoring. The security review must be by someone who is not the agent's sponsor, operator or publisher.",
    right: "machine.agent.manage",
    doneText: "All four checks are confirmed.",
    ...(gatesDone
      ? { state: "done" as const, detail: "" }
      : !agent || !bound
        ? after(plan?.kind === "image" ? "binding the workload" : "connecting the key")
        : mineToDo.length
          ? {
              state: "you" as const,
              detail: `Confirm: ${mineToDo.map((g) => GATE_PLAIN[g].title).join(", ")}.${missing.includes("SECURITY_REVIEW") && mine ? " The security review is for a colleague." : ""}`,
            }
          : { state: "waiting" as const, detail: "The security review must be done by someone who is not this agent's sponsor, operator or publisher. Send a colleague the link to this page." }),
  });

  add({
    id: "activation",
    title: "Switch the agent on",
    why: "Until then the agent cannot do anything. It still acts only through the grants and mandates it is given.",
    right: "machine.agent.activate",
    doneText: "The agent is active.",
    ...(agent?.status === "ACTIVE"
      ? { state: "done" as const, detail: "" }
      : !gatesDone || !bound
        ? after("the four safety checks")
        : agent?.status === "DRAFT"
          ? { state: "you" as const, detail: "Send it for activation." }
          : mine
            ? { state: "waiting" as const, detail: "You answer for this agent, so a colleague switches it on. Send them the link to this page." }
            : { state: "you" as const, detail: "Check the agent, then switch it on." }),
  });

  return steps;
}

/** The plan read back from the page address (`?name=…&tools=a,b&kind=image`), or null when it is not complete. No kind means an API agent. */
export function planFromQuery(name: string | null, tools: string | null, kind: string | null = null): Plan | null {
  const n = (name ?? "").trim();
  const t = (tools ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (!blueprintIdFor(n) || !t.length) return null;
  return { name: n, tools: [...new Set(t)], kind: kind === "image" ? "image" : "api" };
}

export function planToQuery(p: Plan): string {
  return `?name=${encodeURIComponent(p.name)}&tools=${encodeURIComponent(p.tools.join(","))}${p.kind === "image" ? "&kind=image" : ""}`;
}

/* ------------------------------------------------------------------ one press per visit */

/** One action the page can take for the person. A visit's button runs several of them in order. */
export type Op = "register" | "create_release" | "create_agent" | "bind" | "attest" | "submit" | "approve_build" | "approve_release" | "activate";

/** What one press does for this person now: the actions, in order, the gates they confirm, and what they wait for when there is nothing. */
export type Batch = {
  /** The creator registers the software and sets the agent up; the approver approves and switches it on. */
  role: "creator" | "approver";
  ops: Op[];
  /** The checks this person confirms with the same press (one tick: "these are true"). */
  gates: AgentGate[];
  /** When `ops` is empty: what the other person has to do. */
  waitingFor: string;
};

export const OP_TEXT: Record<Op, string> = {
  register: "Register the agent's own software",
  create_release: "Describe the agent (its software and tools)",
  create_agent: "Create the agent",
  bind: "Connect the software to the agent",
  attest: "Record the checks you confirm",
  submit: "Send it for activation",
  approve_build: "Approve the software",
  approve_release: "Approve the description",
  activate: "Switch the agent on",
};

/**
 * The actions one press may run for this person, worked out from what the server holds. The rules it keeps are the server's:
 *  - the person who registers the software never approves it, and the person who describes the agent never approves the description;
 *  - an agent can be created from a description that is not approved yet, but connected only to approved software;
 *  - where releases must run approved software (`enforced`, every environment but local, test and dev) the description waits for the approval;
 *  - the security review and switching on are for someone outside the agent's chain (sponsor, operator, publisher, registrant), unless waived.
 * So the creator presses once to register and once to set everything up, and the colleague presses once to approve and switch it on
 * (twice where releases must wait for approved software).
 */
export function nextBatch(i: CreateInputs & { enforced: boolean }): Batch {
  const plan = i.plan;
  const none = (role: Batch["role"], waitingFor: string): Batch => ({ role, ops: [], gates: [], waitingFor });
  if (!plan) return none("creator", "");
  const build = ownBuild(i.builds, plan);
  if (!build) return { role: "creator", ops: ["register"], gates: [], waitingFor: "" };
  const release = ownRelease(i.releases, plan, build);
  const agent = ownAgent(i.agents, release);
  const attested = new Set(Object.keys(i.detail?.readiness?.attestations ?? {}) as AgentGate[]);
  const waived = Boolean(i.detail?.readiness?.independence_waiver_available);
  const bound = plan.kind === "image" ? Boolean(activeWorkload(i.workloads ?? [], agent?.agent_principal_id)) : Boolean(i.binding?.bound && i.binding.binding?.status === "ACTIVE");
  const buildOk = build.review_status === "APPROVED";
  const thing = SOFTWARE[plan.kind].thing;

  if (build.registered_by === i.me) {
    const ops: Op[] = [];
    let hasRelease = Boolean(release);
    if (!hasRelease && (buildOk || !i.enforced)) {
      ops.push("create_release");
      hasRelease = true;
    }
    const hasAgent = Boolean(agent) || hasRelease;
    if (hasRelease && !agent) ops.push("create_agent");
    if (hasAgent && buildOk && !bound) ops.push("bind");
    // The creator is in the chain, so the security review is a colleague's, unless the company has waived independence.
    const gates = hasAgent ? GATES.filter((g) => !attested.has(g) && (g !== "SECURITY_REVIEW" || (waived && Boolean(agent)))) : [];
    if (gates.length) ops.push("attest");
    if (hasAgent && (!agent || agent.status === "DRAFT")) ops.push("submit");
    if (ops.length) return { role: "creator", ops, gates, waitingFor: "" };
    return none(
      "creator",
      !buildOk
        ? `a colleague approves the ${thing}`
        : release?.review_status !== "APPROVED" || !attested.has("SECURITY_REVIEW") || agent?.status !== "ACTIVE"
          ? "a colleague approves the description, does the security review and switches the agent on"
          : "",
    );
  }

  // Anyone else is the approver. They never draft the description: that would make them its publisher, who may not approve it or switch the agent on.
  const ops: Op[] = [];
  if (build.review_status === "DRAFT") ops.push("approve_build");
  const willBuildOk = buildOk || ops.includes("approve_build");
  const releaseMine = release?.publisher_principal_id === i.me;
  if (release?.review_status === "DRAFT" && !releaseMine) ops.push("approve_release");
  const willReleaseOk = release?.review_status === "APPROVED" || ops.includes("approve_release");
  if (agent && willBuildOk && !bound) ops.push("bind");
  const outside = agent ? !inChain(agent, i.me) || waived : false;
  const gates = agent ? GATES.filter((g) => !attested.has(g) && (g !== "SECURITY_REVIEW" || outside)) : [];
  if (gates.length) ops.push("attest");
  const allGates = GATES.every((g) => attested.has(g) || gates.includes(g));
  const willBind = bound || ops.includes("bind");
  if (agent && agent.status !== "ACTIVE" && outside && willReleaseOk && willBind && allGates) {
    if (agent.status === "DRAFT") ops.push("submit");
    ops.push("activate");
  }
  if (ops.length) return { role: "approver", ops, gates, waitingFor: "" };
  return none("approver", agent?.status === "ACTIVE" ? "" : release ? "the person setting it up finishes their part" : `the person who registered the ${thing} describes the agent`);
}
