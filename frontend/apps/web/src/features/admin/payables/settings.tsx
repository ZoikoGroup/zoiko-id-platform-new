"use client";

import type { Payables as AP } from "@zoiko/api-client";
import { Banner, Button, Card, Select, Switch, TextField } from "@zoiko/ui";
import Link from "next/link";
import { useState } from "react";

import { ApiErrorView, QueryView, useCellMutation, useCellQuery } from "@/lib/cell";

import { agentsFor, mandatesFor } from "../agents/tool-run-logic";

import { BILL_JOB, PURCHASE_JOB, billAgentPolicy, billAgentSteps, cleanAmount, money } from "./payables-logic";
import { BillAgentSteps } from "./bill-agent-steps";
import { JobAgents } from "./job-agents";
import { ALL, KEYS } from "./shared";

export function SettingsSection() {
  const policy = useCellQuery(KEYS.policy, (a) => a.payables.policy());
  return (
    <QueryView query={policy}>
      {(p) => (
        <div className="space-y-4">
          {p.is_default ? (
            <Banner tone="info" title="The platform's defaults are in force">
              Save the company&apos;s own rules below. Until then: {p.currency}, an agent approves up to {money(p.agent_limit, p.currency)}, two people above{" "}
              {money(p.two_person_limit, p.currency)}, new bank details wait {p.bank_hold_hours} hours.
            </Banner>
          ) : null}
          <PolicyCard policy={p} />
          <BillAgentCard policy={p} />
          <BillAgentCard policy={p} purchases />
          <AuditAgentCard policy={p} />
          <AutomationCard policy={p} />
        </div>
      )}
    </QueryView>
  );
}

function PolicyCard({ policy }: { policy: AP.Policy }) {
  const [f, setF] = useState({
    currency: policy.currency,
    agent_limit: policy.agent_limit,
    two_person_limit: policy.two_person_limit,
    duplicate_window_days: String(policy.duplicate_window_days),
    match_tolerance_pct: policy.match_tolerance_pct,
    bank_hold_hours: String(policy.bank_hold_hours),
  });
  const [problem, setProblem] = useState<string | null>(null);
  const save = useCellMutation((a, body: AP.PolicyIn) => a.payables.savePolicy(body), { invalidate: ALL, success: "Payables rules saved" });
  const set = (k: keyof typeof f) => (v: string) => setF((x) => ({ ...x, [k]: v }));
  function submit() {
    const agent = cleanAmount(f.agent_limit);
    const two = cleanAmount(f.two_person_limit);
    const whole = (v: string) => (/^\d{1,4}$/.test(v.trim()) ? Number(v) : NaN);
    if (!/^[A-Z]{3}$/.test(f.currency.trim().toUpperCase())) return setProblem("The currency is three letters, like INR.");
    if (!/^\d+\.\d{2}$/.test(agent) || !/^\d+\.\d{2}$/.test(two)) return setProblem("The limits are amounts, like 1000.00.");
    if (Number(agent) > Number(two)) return setProblem("The agent's limit cannot be above the two-person limit.");
    if (Number.isNaN(whole(f.duplicate_window_days)) || Number.isNaN(whole(f.bank_hold_hours))) return setProblem("Days and hours are whole numbers.");
    if (!/^\d{1,2}(\.\d{1,2})?$/.test(f.match_tolerance_pct.trim())) return setProblem("The tolerance is a percentage, like 2.");
    setProblem(null);
    save.mutate({
      currency: f.currency.trim().toUpperCase(),
      agent_limit: agent,
      two_person_limit: two,
      duplicate_window_days: whole(f.duplicate_window_days),
      match_tolerance_pct: Number(f.match_tolerance_pct).toFixed(2),
      bank_hold_hours: whole(f.bank_hold_hours),
      version: policy.version,
    });
  }
  return (
    <Card
      title="Approval rules"
      description="Changing these is a high-risk action: you may be asked to confirm with your passkey."
      actions={
        <Button size="sm" pending={save.isPending} onPress={submit}>
          Save rules
        </Button>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <TextField label="Company currency" mono value={f.currency} onChange={(v) => set("currency")(v.toUpperCase())} description="A bill in another currency goes to two people." />
        <TextField label="An agent approves up to" mono value={f.agent_limit} onChange={set("agent_limit")} description="Only clean bills from verified suppliers, and only within its mandate." />
        <TextField label="Two people approve above" mono value={f.two_person_limit} onChange={set("two_person_limit")} />
        <TextField label="Look for duplicates over (days)" mono value={f.duplicate_window_days} onChange={set("duplicate_window_days")} />
        <TextField label="Order match tolerance (%)" mono value={f.match_tolerance_pct} onChange={set("match_tolerance_pct")} description="How far a bill may exceed what was received." />
        <TextField label="Hold after a bank change (hours)" mono value={f.bank_hold_hours} onChange={set("bank_hold_hours")} description="Bills to that supplier are not paid until it ends." />
      </div>
      {problem ? (
        <Banner tone="danger" title="Check the rules">
          {problem}
        </Banner>
      ) : null}
      {save.error ? <ApiErrorView error={save.error} /> : null}
    </Card>
  );
}

/** The bill agent, or with `purchases` the purchase agent (CR-208): the same choices and steps, plus the purchase agent's limit. */
function BillAgentCard({ policy, purchases = false }: { policy: AP.Policy; purchases?: boolean }) {
  const job = purchases ? PURCHASE_JOB : BILL_JOB;
  const current = purchases ? policy.purchase_run : policy.auto_run;
  const name = purchases ? "Purchase agent" : "Bill agent";
  const agents = useCellQuery(["agents", "list", ""], (a) => a.agents.list(undefined));
  const mandates = useCellQuery(["mandates", "list", "active"], (a) => a.mandates.list({ status: "ACTIVE", limit: 200 }));
  const [agentId, setAgentId] = useState(current?.agent_id ?? "");
  const [mandateId, setMandateId] = useState(current?.mandate_id ?? "");
  const [limit, setLimit] = useState(policy.purchase_run?.limit ?? "");
  const save = useCellMutation((a, body: AP.PolicyIn) => a.payables.savePolicy(body), { invalidate: ALL, success: `${name} saved` });
  const eligible = agentsFor(agents.data?.items ?? [], job.tool);
  const usable = agentId ? mandatesFor(mandates.data?.items ?? [], agentId, job.tool) : [];
  const chosen = usable.find((m) => m.mandate_id === mandateId);
  // whether agent governance would refuse this agent: read only, so a person sees the missing step before pressing Run bill agent
  const gov = useCellQuery(["agents", "governance", "overview"], (a) => a.agentGovernance.overview(), { enabled: Boolean(agentId) });
  const baseline = useCellQuery(["agents", "governance", "baseline"], (a) => a.agentGovernance.baseline(), { enabled: Boolean(agentId) });
  const versions = useCellQuery(["agents", "governance", "policy", agentId], (a) => a.agentGovernance.policyVersions(agentId), { enabled: Boolean(agentId) });
  const delegates = useCellQuery(["agents", "governance", "delegates"], (a) => a.agentGovernance.delegates(), { enabled: Boolean(agentId) });
  const requests = useCellQuery(["agents", "governance", "requests", agentId], (a) => a.agentGovernance.requests({ agent_id: agentId }), { enabled: Boolean(agentId), refetchInterval: 15000 });
  const region = baseline.data?.allowed_regions?.[0];
  const [now] = useState(() => Date.now());
  const off = gov.data?.mode === "off";
  const unreadable = Boolean(gov.error || baseline.error || versions.error || requests.error);
  const governance = baseline.data && versions.data && requests.data && !off
    ? { baseline: baseline.data, delegates: delegates.data?.items ?? null, versions: versions.data.items, requests: requests.data.items }
    : null;
  const steps = agentId && (governance || off || unreadable)
    ? billAgentSteps({ saved: current?.agent_id === agentId, autoRun: Boolean(policy.auto_run_on_ready), now, governance, job })
    : null;
  const ask = useCellMutation<void, unknown>(
    async (a) => {
      const draft = await a.agentGovernance.draftPolicy(agentId, billAgentPolicy(region!, Date.now(), versions.data?.items.find((v) => v.state === "ACTIVE"), job));
      return a.agentGovernance.requestChange(agentId, { policy_id: draft.policy_id, reason_code: "ACCESS_REVIEW" });
    },
    { invalidate: [["agents", "governance"]], success: "Sent for approval" },
  );
  const typed = cleanAmount(limit);
  const limitOk = /^\d+\.\d{2}$/.test(typed) && Number(typed) > 0;
  function submit() {
    if (!chosen) return;
    const run = { agent_id: agentId, mandate_id: chosen.mandate_id, represented_principal_id: chosen.represented_principal_id };
    save.mutate(purchases ? { purchase_run: { ...run, limit: typed }, version: policy.version } : { auto_run: run, version: policy.version });
  }
  return (
    <Card
      title={name}
      description={
        purchases
          ? "When someone asks for a purchase, this agent approves it at once if the supplier is in your list, the amount is within the limit below and nothing looks wrong. Above the limit, or if a check fails, another person approves it. Nothing is paid."
          : "The agent that looks at new bills when someone presses Run bill agent on Bills, or as soon as a bill is ready when that is turned on below. A person always starts it; each bill is then checked against the agent's mandate and these rules."
      }
      actions={
        <div className="flex gap-2">
          {current ? (
            <Button size="sm" variant="secondary" isDisabled={save.isPending} onPress={() => save.mutate(purchases ? { purchase_run: null, version: policy.version } : { auto_run: null, version: policy.version })}>
              Stop using an agent
            </Button>
          ) : null}
          <Button
            size="sm"
            pending={save.isPending}
            isDisabled={!chosen || (purchases && !limitOk)}
            onPress={submit}
          >
            {purchases ? "Save purchase agent" : "Save bill agent"}
          </Button>
        </div>
      }
    >
      <JobAgents
        agents={agents.data?.items ?? []}
        tool={job.tool}
        baseName={purchases ? "Purchase approval agent" : "Invoice approval agent"}
        inUse={current?.agent_id ?? null}
        mandates={mandates.data?.items ?? []}
        busy={save.isPending}
        onUse={(id) => {
          const own = mandatesFor(mandates.data?.items ?? [], id, job.tool);
          setAgentId(id);
          setMandateId(own.length === 1 ? own[0]!.mandate_id : "");
        }}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <Select
          label="Agent"
          value={agentId || null}
          onChange={(v) => {
            setAgentId(v);
            setMandateId("");
          }}
          placeholder={eligible.length === 0 ? `No active agent holds the ${job.tool} tool` : "Choose the agent…"}
          options={eligible.map((a) => ({ id: a.agent_principal_id, label: a.agent_name, description: a.agent_principal_id }))}
        />
        <Select
          label="Mandate"
          value={mandateId || null}
          onChange={setMandateId}
          placeholder={!agentId ? "Choose the agent first" : usable.length === 0 ? `This agent has no active mandate for ${job.tool}` : "Choose the mandate…"}
          options={usable.map((m) => ({
            id: m.mandate_id,
            label: m.value_limit ? `Up to ${money(m.value_limit, m.currency ?? "")}` : "No value limit",
            description: `${m.mandate_id} · until ${new Date(m.valid_to).toLocaleDateString()}`,
          }))}
          description={purchases ? "A purchase the mandate cannot cover goes to another person." : "A bill the mandate cannot cover goes to people."}
        />
        {purchases ? (
          <TextField
            label={`The agent approves up to (${policy.currency})`}
            isRequired
            mono
            value={limit}
            onChange={setLimit}
            placeholder="5000.00"
            description="Above this, another person approves."
          />
        ) : null}
      </div>
      {purchases && agents.data && eligible.length === 0 ? (
        <Banner tone="warn" title="No agent can approve purchases yet">
          Only an agent with the tool <span className="font-mono text-xs">purchases.approve</span> is listed. To set one up:
          <ol className="mt-2 list-decimal pl-5">
            <li>
              <Link className="font-medium underline" href="/admin/agents?tab=tools">Open Tools</Link>, register <strong>Approve purchases</strong> and activate it.
            </li>
            <li>
              <Link className="font-medium underline" href="/admin/agents">Create an agent</Link> with the tool purchases.approve.
            </li>
            <li>Give that agent a mandate, then come back and choose it here.</li>
          </ol>
        </Banner>
      ) : null}
      {steps ? <BillAgentSteps steps={steps} shadow={gov.data?.mode === "shadow"} asking={ask.isPending} onAsk={() => ask.mutate(undefined)} /> : null}
      {ask.error ? <ApiErrorView error={ask.error} /> : null}
      {current && !usable.some((m) => m.mandate_id === current.mandate_id) && mandates.data ? (
        <Banner tone="warn" title="The saved mandate is no longer active">
          The agent leaves everything to people until you choose an active mandate.
        </Banner>
      ) : null}
      {save.error ? <ApiErrorView error={save.error} /> : null}
    </Card>
  );
}

/** The audit agent: no mandate and no limit, because it only reads. */
function AuditAgentCard({ policy }: { policy: AP.Policy }) {
  const agents = useCellQuery(["agents", "list", ""], (a) => a.agents.list(undefined));
  const [agentId, setAgentId] = useState(policy.audit_run?.agent_id ?? "");
  const save = useCellMutation((a, body: AP.PolicyIn) => a.payables.savePolicy(body), { invalidate: ALL, success: "Audit agent saved" });
  const eligible = agentsFor(agents.data?.items ?? [], "evidence.lookup");
  return (
    <Card
      title="Audit agent"
      description="After a bill or purchase is approved, this agent reads its history and checks it: an approval is recorded, nobody approved their own by hand, an agent stayed inside its limit, and bills do not exceed what was received. It only reads."
      actions={
        <div className="flex gap-2">
          {policy.audit_run ? (
            <Button size="sm" variant="secondary" isDisabled={save.isPending} onPress={() => save.mutate({ audit_run: null, version: policy.version })}>
              Stop using an agent
            </Button>
          ) : null}
          <Button size="sm" pending={save.isPending} isDisabled={!agentId} onPress={() => save.mutate({ audit_run: { agent_id: agentId }, version: policy.version })}>
            Save audit agent
          </Button>
        </div>
      }
    >
      <JobAgents
        agents={agents.data?.items ?? []}
        tool="evidence.lookup"
        baseName="Audit agent"
        inUse={policy.audit_run?.agent_id ?? null}
        mandates={null}
        busy={save.isPending}
        onUse={(id) => {
          setAgentId(id);
          save.mutate({ audit_run: { agent_id: id }, version: policy.version });
        }}
      />
      <Select
        label="Agent"
        value={agentId || null}
        onChange={setAgentId}
        className="max-w-sm"
        placeholder={eligible.length === 0 ? "No active agent holds the evidence.lookup tool" : "Choose the agent…"}
        options={eligible.map((a) => ({ id: a.agent_principal_id, label: a.agent_name, description: a.agent_principal_id }))}
      />
      {agents.data && eligible.length === 0 ? (
        <Banner tone="warn" title="Set one up first">
          <ol className="list-decimal pl-5">
            <li>
              <Link className="font-medium underline" href="/admin/agents?tab=tools">Open Tools</Link>, register <strong>Read evidence and audit</strong> and activate it.
            </li>
            <li>
              <Link className="font-medium underline" href="/admin/agents">Create an agent</Link> with the tool evidence.lookup, then choose it here.
            </li>
          </ol>
        </Banner>
      ) : null}
      {save.error ? <ApiErrorView error={save.error} /> : null}
    </Card>
  );
}

/** CR-191: the two company switches that take the manual steps out of a clean bill. Each saves on its own, at once. */
function AutomationCard({ policy }: { policy: AP.Policy }) {
  const save = useCellMutation((a, body: AP.PolicyIn) => a.payables.savePolicy(body), { invalidate: ALL, success: "Saved" });
  const agentSet = policy.auto_run !== null;
  return (
    <Card title="Automatic steps" description="Both are off until you turn them on. Neither lets an agent add a bill or change bank details.">
      <div className="space-y-4">
        <div>
          <Switch
            isSelected={policy.auto_run_on_ready}
            isDisabled={save.isPending || !agentSet}
            onChange={(v) => save.mutate({ auto_run_on_ready: v, version: policy.version })}
          >
            Run the bill agent as soon as a bill is ready
          </Switch>
          <p className="mt-1 text-sm text-ink-muted">
            {agentSet
              ? "When someone adds or corrects a bill, the bill agent looks at it straight away, as if they had pressed Run bill agent. It runs under their sign-in; if they may not start the agent, the bill simply waits."
              : "Choose the bill agent above first."}
          </p>
        </div>
        <div>
          <Switch isSelected={policy.add_read_bills} isDisabled={save.isPending} onChange={(v) => save.mutate({ add_read_bills: v, version: policy.version })}>
            Add an uploaded bill at once when it was read clearly
          </Switch>
          <p className="mt-1 text-sm text-ink-muted">
            Only when the reader found the supplier (already in your supplier list), the reference, the amount and the currency, and it is not a duplicate. Anything less is shown for a person
            to finish, as today.
          </p>
        </div>
        {save.error ? <ApiErrorView error={save.error} /> : null}
      </div>
    </Card>
  );
}
