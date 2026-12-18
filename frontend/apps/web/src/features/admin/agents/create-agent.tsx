"use client";

import type { AgentItem, BlueprintRelease, BuildItem, ToolItem } from "@zoiko/api-client";
import { Badge, Banner, Button, ButtonLink, Card, Checkbox, CopyId, LoadingRows, PageHeader, Select, TextField } from "@zoiko/ui";
import { useRouter, useSearchParams } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";

import { ApiErrorView, useCellMutation, useCellQuery } from "@/lib/cell";
import { UserText } from "@/lib/user-text";

import { useMe } from "../authority/shared";
import { manifestDigest } from "./agents-logic";
import { RegisterApiClientDialog } from "./api-agent";
import {
  GATES,
  GATE_PLAIN,
  OP_TEXT,
  blueprintIdFor,
  clientNameFor,
  nextBatch,
  nextVersion,
  ownAgent,
  ownBuild,
  ownRelease,
  pickableTools,
  planCreateSteps,
  planFromQuery,
  planToQuery,
  progress,
  keyAgentCanUse,
  platformRuns,
  readsOrUndoes,
  stepToShow,
  suggestedAudience,
  type Batch,
  type CreateStep,
  type Plan,
  type StepState,
} from "./create-agent-logic";
import { PersonSelect } from "./pickers";
import { AGENTS_KEY, BLUEPRINTS_KEY, BUILDS_KEY, TOOLS_KEY } from "./shared";

const ALL_KEYS = [AGENTS_KEY, BUILDS_KEY, BLUEPRINTS_KEY, TOOLS_KEY];

const BADGE: Record<StepState, { tone: "ok" | "warn" | "neutral"; text: string }> = {
  done: { tone: "ok", text: "Done" },
  you: { tone: "warn", text: "Your turn" },
  waiting: { tone: "neutral", text: "Waiting for a colleague" },
  blocked: { tone: "neutral", text: "Later" },
};

type Ctx = {
  me: string;
  plan: Plan | null;
  tools: ToolItem[];
  key: BuildItem | null;
  release: BlueprintRelease | undefined;
  releases: BlueprintRelease[];
  agent: AgentItem | undefined;
  organizationId: string | null;
  missingGates: string[];
  waiver: boolean;
};

/** Step 1: a name and the tools, chosen from the company's active tools. Kept in the page address. */
function PlanForm({ tools, onDone }: { tools: ToolItem[]; onDone: (p: Plan) => void }) {
  const [name, setName] = useState("");
  const [picked, setPicked] = useState<Record<string, boolean>>({});
  const active = pickableTools(tools);
  // A tool a key-signed agent could never use is never put in the plan.
  const chosen = active.filter((t) => picked[t.tool_id] && keyAgentCanUse(t)).map((t) => t.tool_id);
  const ok = Boolean(blueprintIdFor(name)) && chosen.length > 0;
  if (!active.length) {
    return (
      <Banner tone="warn" title="No tools to give it yet">
        An agent may only use tools that are registered and switched on. Register one on the Tools tab first, then come back.{" "}
        <a className="font-medium underline" href="/admin/agents?tab=tools">
          Open Tools
        </a>
      </Banner>
    );
  }
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (ok) onDone({ name: name.trim(), tools: chosen });
      }}
    >
      <TextField label="Agent name" isRequired value={name} onChange={setName} placeholder="Invoice reader" description="What your team will call it. Its software and its release are named after it." />
      <div className="rounded-lg border border-border bg-surface-sunken p-3">
        <p className="text-sm font-medium text-ink">Signs in with a key (API)</p>
        <p className="mt-0.5 text-xs text-ink-muted">A script, service or AI assistant that calls the platform&apos;s API.</p>
      </div>
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium text-ink">What may it use?</legend>
        <p className="text-xs text-ink-muted">
          An agent that signs in with a key proves only its key, which is enough for the risk 1 tools it calls itself. The platform&apos;s own tools (approving
          bills, purchase requests, reading evidence) run inside the platform, like the access readiness agent: a person starts the agent from Agents &gt; Run a
          tool.
        </p>
        {active.map((t) => (
          <Checkbox
            key={t.tool_id}
            isSelected={Boolean(picked[t.tool_id]) && keyAgentCanUse(t)}
            isDisabled={!keyAgentCanUse(t)}
            onChange={(on) => setPicked((p) => ({ ...p, [t.tool_id]: on }))}
          >
            <span className="font-mono text-xs">{t.tool_id}</span>
            <span className="ml-2 text-xs text-ink-muted">{t.canonical_action}</span>
            {!keyAgentCanUse(t) ? (
              <Badge size="xs" tone="neutral">
                risk {t.default_risk_class}: not for a key agent
              </Badge>
            ) : platformRuns(t) && t.default_risk_class > 1 ? (
              <Badge size="xs" tone="info">
                risk {t.default_risk_class}: started from Run a tool
              </Badge>
            ) : !readsOrUndoes(t) ? (
              <Badge size="xs" tone="warn">
                may be refused
              </Badge>
            ) : null}
          </Checkbox>
        ))}
      </fieldset>
      {name.trim() && !blueprintIdFor(name) ? <p className="text-xs text-danger-fg">Use at least two letters or digits in the name.</p> : null}
      <Button size="lg" type="submit" isDisabled={!ok}>
        Continue
      </Button>
    </form>
  );
}

/** The one button of this visit: it runs, in order, everything this person can do now (see nextBatch). */
function BatchAction({ batch, ctx, onRegister }: { batch: Batch; ctx: Ctx; onRegister: () => void }) {
  const qc = useQueryClient();
  const [sponsor, setSponsor] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const plan = ctx.plan;
  const bp = plan ? blueprintIdFor(plan.name) : "";
  const run = useCellMutation<void, null>(
    async (api) => {
      const key = ctx.key;
      let release = ctx.release ? { blueprint_id: ctx.release.blueprint_id, version: ctx.release.version, artifact_digest: ctx.release.artifact_digest } : null;
      let agentId = ctx.agent?.agent_principal_id ?? "";
      try {
        for (const op of batch.ops) {
          if (op === "approve_build") await api.agents.approveBuild(key?.build_id ?? "");
          else if (op === "create_release") {
            const used = (plan?.tools ?? []).map((id) => ({ tool_id: id, version: ctx.tools.find((t) => t.tool_id === id)?.version ?? "1.0.0" }));
            const made = await api.agents.createBlueprint({
              blueprint_id: bp,
              version: nextVersion(ctx.releases, bp),
              artifact_digest: key?.artifact_digest ?? "", // exactly this agent's own software: never chosen from a list
              tool_manifest_digest: await manifestDigest(used),
              publisher_principal_id: ctx.me,
            });
            release = { blueprint_id: made.blueprint_id, version: made.version, artifact_digest: key?.artifact_digest ?? "" };
          } else if (op === "approve_release") await api.agents.approveBlueprint(release?.blueprint_id ?? "", release?.version ?? "");
          else if (op === "create_agent") {
            const made = await api.agents.register({
              agent_name: plan?.name ?? "",
              blueprint_id: release?.blueprint_id ?? "",
              blueprint_version: release?.version ?? "",
              operator_principal_id: ctx.me,
              sponsor_principal_id: sponsor || ctx.me,
              owning_organization_id: ctx.organizationId,
              model_provider: "",
              allowed_tools: plan?.tools ?? [],
              max_subagent_depth: 0,
            });
            agentId = made.agent_principal_id;
          } else if (op === "bind") await api.agents.bindApiClient(agentId);
          else if (op === "attest") for (const g of batch.gates) await api.agents.attest(agentId, g, GATE_PLAIN[g].note);
          else if (op === "submit") await api.agents.submit(agentId);
          else if (op === "activate") await api.agents.activate(agentId);
        }
      } finally {
        // A failure part-way leaves what was done done: refresh, and the next press carries on from there.
        for (const k of ALL_KEYS) await qc.invalidateQueries({ queryKey: k });
      }
      return null;
    },
    { success: batch.ops.includes("activate") ? "The agent is active" : "Done" },
  );

  if (batch.ops[0] === "register") {
    return (
      <Button size="lg" onPress={onRegister}>
        Make the key and register it
      </Button>
    );
  }
  if (!batch.ops.length) return null;
  const blocked = batch.gates.length > 0 && !confirmed;
  return (
    <div className="space-y-4">
      <div>
        <p className="text-sm font-medium text-ink">This button will:</p>
        <ol className="mt-1 list-decimal space-y-0.5 pl-5 text-sm text-ink-muted">
          {batch.ops.map((op) => (
            <li key={op}>{OP_TEXT[op]}</li>
          ))}
        </ol>
      </div>
      {batch.ops.includes("create_agent") ? (
        <PersonSelect label="Who answers for it (its sponsor)" value={sponsor || ctx.me} onChange={setSponsor} description="An active member of your company. Defaults to you." isRequired />
      ) : null}
      {batch.gates.length ? (
        <Checkbox isSelected={confirmed} onChange={setConfirmed}>
          <span className="font-medium">I confirm these are true:</span>
          <ul className="mt-1 list-disc pl-5 text-xs text-ink-muted">
            {batch.gates.map((g) => (
              <li key={g}>
                <span className="text-ink">{GATE_PLAIN[g].title}</span>: {GATE_PLAIN[g].note}
              </li>
            ))}
          </ul>
        </Checkbox>
      ) : null}
      <Act
        m={run}
        label={batch.role === "approver" ? (batch.ops.includes("activate") ? "Approve and switch on" : "Approve") : batch.ops.includes("create_agent") ? "Set up the agent" : "Finish setting it up"}
        onPress={() => run.mutate(undefined)}
        disabled={blocked}
      />
    </div>
  );
}

function Act({ m, label, onPress, disabled }: { m: { isPending: boolean; error: unknown }; label: string; onPress: () => void; disabled?: boolean }) {
  return (
    <div className="space-y-2">
      <Button size="lg" pending={m.isPending} isDisabled={disabled} onPress={onPress}>
        {label}
      </Button>
      {m.error ? <ApiErrorView error={m.error} /> : null}
    </div>
  );
}

function StepRow({ n, step, current }: { n: number; step: CreateStep; current: boolean }) {
  const b = BADGE[step.state];
  return (
    <li className={`rounded-card border p-3 ${current ? "border-brand-500 bg-brand-50/40" : "border-border"}`} aria-current={current ? "step" : undefined}>
      <details open={current}>
        <summary className="flex min-h-11 cursor-pointer flex-wrap items-center gap-x-3 gap-y-1 text-sm">
          <span className="font-medium text-ink">
            {n}. {step.title}
          </span>
          <Badge tone={b.tone}>{b.text}</Badge>
        </summary>
        <div className="mt-2 space-y-1 pl-1 text-sm text-ink-muted">
          <p>{step.why}</p>
          {step.state === "done" ? step.doneText ? <p className="font-medium text-ink">{step.doneText}</p> : null : step.detail ? <p className="text-ink">{step.detail}</p> : null}
        </div>
      </details>
    </li>
  );
}

/** One page for creating an agent that signs in with a key: a name and its tools, then one button per step. Both people open the same link; each finds their own step. */
export function CreateAgentPage() {
  const me = useMe();
  const router = useRouter();
  const params = useSearchParams();
  const nameQ = params.get("name");
  const toolsQ = params.get("tools");
  const plan = useMemo(() => planFromQuery(nameQ, toolsQ), [nameQ, toolsQ]);
  const tools = useCellQuery(TOOLS_KEY, (api) => api.agents.tools());
  const builds = useCellQuery(BUILDS_KEY, (api) => api.agents.builds());
  const releases = useCellQuery(BLUEPRINTS_KEY, (api) => api.agents.blueprints());
  const agents = useCellQuery(AGENTS_KEY, (api) => api.agents.list());
  const company = useCellQuery(["tenant", "me"], (api) => api.tenant.me());
  const key = plan ? ownBuild(builds.data?.items ?? [], plan) : null;
  const release = plan ? ownRelease(releases.data?.items ?? [], plan, key) : undefined;
  const agent = ownAgent(agents.data?.items ?? [], release);
  const agentId = agent?.agent_principal_id ?? "";
  const detail = useCellQuery([...AGENTS_KEY, "detail", agentId], (api) => api.agents.get(agentId), { enabled: Boolean(agentId) });
  const binding = useCellQuery([...AGENTS_KEY, "api-binding", agentId], (api) => api.agents.apiBinding(agentId), { enabled: Boolean(agentId) });
  const [registering, setRegistering] = useState(false);

  const ready = [tools, builds, releases, agents].every((q) => q.isSuccess || q.isError) && Boolean(me);
  const steps = useMemo(
    () =>
      planCreateSteps({
        me: me ?? "",
        plan,
        tools: tools.data?.items ?? [],
        builds: builds.data?.items ?? [],
        releases: releases.data?.items ?? [],
        agents: agents.data?.items ?? [],
        detail: detail.data ?? null,
        binding: binding.data ?? null,
      }),
    [me, plan, tools.data, builds.data, releases.data, agents.data, detail.data, binding.data],
  );
  const current = stepToShow(steps);
  const batch = nextBatch({
    me: me ?? "",
    plan,
    tools: tools.data?.items ?? [],
    builds: builds.data?.items ?? [],
    releases: releases.data?.items ?? [],
    agents: agents.data?.items ?? [],
    detail: detail.data ?? null,
    binding: binding.data ?? null,
    enforced: builds.data?.enforced ?? true,
  });
  const { done, total } = progress(steps);
  const attested = Object.keys(detail.data?.readiness.attestations ?? {});
  const ctx: Ctx = {
    me: me ?? "",
    plan,
    tools: tools.data?.items ?? [],
    key,
    release,
    releases: releases.data?.items ?? [],
    agent,
    organizationId: company.data?.organization_id ?? null,
    missingGates: GATES.filter((g) => !attested.includes(g)),
    waiver: Boolean(detail.data?.readiness.independence_waiver_available),
  };
  const link = typeof window !== "undefined" && plan ? `${window.location.origin}/admin/agents/new${planToQuery(plan)}` : "";

  return (
    <>
      <PageHeader
        title={plan ? `Create agent: ${plan.name}` : "Create an agent"}
        description="Name it and tick what it may use. After that each visit is one button that does everything you can do, and the right key and release are chosen for you."
        breadcrumbs={[{ label: "Agents & Mandates", href: "/admin/agents" }, { label: "Create an agent" }]}
      />
      <div className="space-y-5">
        <Banner tone="info" title="How this works">
          <strong>Two people, a few presses.</strong> You name the agent and register its key, then press once to set it up. A colleague opens the same link and presses once to
          approve it and switch it on (the platform never lets the person who builds an agent approve it). You can leave and come back: this page works out where you are.
        </Banner>
        {link ? (
          <p className="text-xs text-ink-muted">
            Link for your colleague: <CopyId value={link} short={false} label="link to this page" />
          </p>
        ) : null}
        {!ready ? (
          <LoadingRows rows={4} />
        ) : (
          <>
            <div>
              <p className="mb-1 text-sm font-medium text-ink" id="create-progress">
                {done} of {total} steps done
              </p>
              <progress aria-labelledby="create-progress" className="h-2 w-full" max={total} value={done} />
            </div>
            {current ? (
              <Card
                title={current.id === "plan" ? current.title : batch.ops.length ? (batch.role === "approver" ? "Your part: approve" : "Your part: set it up") : "Waiting for a colleague"}
                description={current.id === "plan" ? undefined : batch.ops.length ? "One press does all of this." : undefined}
              >
                <div className="space-y-3 text-sm">
                  {current.id === "plan" ? (
                    <PlanForm tools={tools.data?.items ?? []} onDone={(p) => router.replace(`/admin/agents/new${planToQuery(p)}`)} />
                  ) : batch.ops.length ? (
                    <BatchAction key={batch.ops.join(",")} batch={batch} ctx={ctx} onRegister={() => setRegistering(true)} />
                  ) : (
                    <Banner tone="info" title="Nothing for you to press right now">
                      Next, {batch.waitingFor || "a colleague does their part"}. Send them the link above; this page updates when they are done.
                    </Banner>
                  )}
                </div>
              </Card>
            ) : (
              <Banner tone="ok" title="The agent is active">
                <p>
                  <UserText>{agent?.agent_name ?? ""}</UserText> signs in with its own key
                  {key?.client_descriptor?.client_id ? (
                    <>
                      {" "}
                      (client <span className="font-mono text-xs">{key.client_descriptor.client_id}</span>)
                    </>
                  ) : null}
                  . It can act only through the authority it is given.
                </p>
                <p className="mt-2">
                  Before it can use a tool it needs two more things: a mandate that names what it may do and up to how much, and an approved governance
                  policy (with the company baseline) that lets it call that tool. Without the policy every call is refused.
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <ButtonLink size="sm" href="/admin/agents?tab=mandates">
                    Give it a mandate
                  </ButtonLink>
                  {agent?.agent_principal_id ? (
                    <ButtonLink size="sm" variant="secondary" href={`/admin/agents/governance/${encodeURIComponent(agent.agent_principal_id)}/permissions`}>
                      Set its governance policy
                    </ButtonLink>
                  ) : null}
                  <ButtonLink size="sm" variant="secondary" href="/admin/agents/new">
                    Create another agent
                  </ButtonLink>
                </div>
              </Banner>
            )}
            {plan ? (
              <Card title="All the steps" description="Open any step to read why it exists.">
                <ol className="space-y-2">
                  {steps.map((s, i) => (
                    <StepRow key={s.id} n={i + 1} step={s} current={s.id === current?.id} />
                  ))}
                </ol>
              </Card>
            ) : null}
          </>
        )}
      </div>
      <RegisterApiClientDialog
        key={`${plan?.name ?? ""}|${suggestedAudience(builds.data?.items ?? [])}`}
        isOpen={registering}
        onClose={() => setRegistering(false)}
        defaults={plan ? { name: clientNameFor(plan.name), audiences: suggestedAudience(builds.data?.items ?? []), lockName: true } : undefined}
      />
    </>
  );
}
