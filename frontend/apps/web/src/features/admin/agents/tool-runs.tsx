"use client";

import type { ToolRun, ToolRunResult } from "@zoiko/api-client";
import { Badge, Banner, Button, Card, CopyId, DataTable, EmptyState, Select, TextField, type Column } from "@zoiko/ui";
import { Play } from "lucide-react";
import { useState } from "react";

import { ApiErrorView, QueryView, useCellMutation, useCellQuery } from "@/lib/cell";

import { AGENTS_KEY } from "./shared";
import { RUNNABLE_TOOLS, agentsFor, emptyRun, runBody, runProblems, type RunForm, type RunnableTool } from "./tool-run-logic";

const RUNS_KEY = ["admin", "agents", "tool-runs"];
const BILLS_KEY = ["admin", "agents", "bills"];
const REQUESTS_KEY = ["admin", "agents", "purchase-requests"];

const columns: Column<ToolRun>[] = [
  { key: "when", header: "When", pinned: true, render: (r) => new Date(r.created_at).toLocaleString(), sortValue: (r) => r.created_at },
  { key: "tool", header: "Tool", render: (r) => <span className="font-mono text-xs">{r.tool_id}</span> },
  { key: "outcome", header: "Outcome", render: (r) => (r.outcome === "EXECUTED" ? <Badge tone="ok" size="xs">Done</Badge> : <Badge tone="warn" size="xs">Not done</Badge>) },
  { key: "agent", header: "Agent", render: (r) => <CopyId value={r.agent_id} label="agent" /> },
  { key: "by", header: "Started by", render: (r) => <CopyId value={r.started_by} label="person" /> },
  { key: "receipt", header: "Receipt", render: (r) => <CopyId value={r.action_id} label="tool action" />, defaultHidden: true },
];

/** Start an agent on one of the platform's own tools. The agent acts under its own identity and every gateway check applies; the run names the person who asked. */
export function ToolRunsSection() {
  const agents = useCellQuery([...AGENTS_KEY, ""], (api) => api.agents.list(undefined));
  const bills = useCellQuery(BILLS_KEY, (api) => api.agents.bills());
  const runs = useCellQuery(RUNS_KEY, (api) => api.agents.toolRuns());
  const [form, setForm] = useState<RunForm>(emptyRun());
  const [agentId, setAgentId] = useState("");
  const [problems, setProblems] = useState<string[]>([]);
  const [last, setLast] = useState<ToolRunResult | null>(null);
  const set = (patch: Partial<RunForm>) => setForm((f) => ({ ...f, ...patch }));

  const start = useCellMutation((api, v: { agent: string; body: ReturnType<typeof runBody> }) => api.agents.startToolRun(v.agent, v.body), {
    invalidate: [RUNS_KEY, BILLS_KEY, REQUESTS_KEY],
    success: (r) => (r.outcome === "EXECUTED" ? "The agent did it" : "The agent could not do it"),
    onSuccess: (r) => setLast(r),
  });

  const eligible = agentsFor(agents.data?.items ?? [], form.tool);
  const waiting = (bills.data?.bills ?? []).filter((b) => b.status === "PENDING");

  function submit() {
    const found = [...runProblems(form), ...(agentId ? [] : ["Choose the agent."])];
    setProblems(found);
    setLast(null);
    if (found.length === 0) start.mutate({ agent: agentId, body: runBody(form) });
  }

  return (
    <div className="space-y-4">
      <Banner tone="info" title="The agent does it, not you">
        You tell an active agent what to do. It acts under its own identity: the gateway checks its sponsor, its tool list and its mandate, spends a one-use grant, and signs a receipt. The run records both the agent and you.
      </Banner>
      <Card title="Start an agent on a tool" description="Only active agents that hold the tool are offered.">
        <div className="space-y-4">
          <Select
            label="Tool"
            value={form.tool}
            onChange={(v) => {
              set({ ...emptyRun(v as RunnableTool), tool: v as RunnableTool });
              setAgentId("");
              setLast(null);
            }}
            options={RUNNABLE_TOOLS.map((t) => ({ id: t.id, label: t.label, description: t.description }))}
          />
          <Select
            label="Agent"
            isRequired
            value={agentId || null}
            onChange={setAgentId}
            placeholder={eligible.length === 0 ? "No active agent holds this tool" : "Choose the agent…"}
            options={eligible.map((a) => ({ id: a.agent_principal_id, label: a.agent_name, description: a.agent_principal_id }))}
          />
          {form.tool === "evidence.lookup" ? (
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField label="Kind of object" isRequired mono value={form.targetType} onChange={(v) => set({ targetType: v })} />
              <TextField label="Object id" isRequired mono value={form.targetRef} onChange={(v) => set({ targetRef: v })} />
            </div>
          ) : null}
          {form.tool === "invoices.approve" ? (
            <Select
              label="Bill to approve"
              isRequired
              value={form.billId || null}
              onChange={(v) => set({ billId: v })}
              placeholder={waiting.length === 0 ? "No bill is waiting. Add one on the Bills & purchases tab." : "Choose a bill…"}
              options={waiting.map((b) => ({ id: b.bill_id, label: `${b.vendor} · ${b.reference}`, description: `${b.amount} ${b.currency}` }))}
            />
          ) : null}
          {form.tool === "purchases.create" ? (
            <>
              <div className="grid gap-4 sm:grid-cols-2">
                <TextField label="Vendor" isRequired value={form.vendor} onChange={(v) => set({ vendor: v })} />
                <TextField label="What is being bought" isRequired value={form.description} onChange={(v) => set({ description: v })} />
                <TextField label="Amount" isRequired mono value={form.amount} onChange={(v) => set({ amount: v })} placeholder="12000.00" />
                <TextField label="Currency" isRequired mono value={form.currency} onChange={(v) => set({ currency: v })} />
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <TextField label="Mandate" isRequired mono value={form.mandateId} onChange={(v) => set({ mandateId: v })} description="The mandate the agent executes. It must list this tool and have the capacity." />
                <TextField label="Acting for" isRequired mono value={form.representedId} onChange={(v) => set({ representedId: v })} description="The person the mandate was given by." />
              </div>
            </>
          ) : null}
          {problems.length > 0 ? (
            <Banner tone="danger" title="Check the form">
              {problems.join(" ")}
            </Banner>
          ) : null}
          {start.error ? <ApiErrorView error={start.error} /> : null}
          {last ? (
            <Banner tone={last.outcome === "EXECUTED" ? "ok" : "warn"} title={last.outcome === "EXECUTED" ? "The agent did it" : "The agent could not do it"}>
              {last.outcome === "EXECUTED" ? "A signed receipt was recorded." : `Reason: ${String(last.result.error ?? "see the receipt")}. A signed receipt was recorded.`} Receipt{" "}
              <CopyId value={last.action.action_id} label="tool action" />
            </Banner>
          ) : null}
          <div>
            <Button icon={<Play aria-hidden className="size-4" />} pending={start.isPending} onPress={submit}>
              Run as the agent
            </Button>
          </div>
        </div>
      </Card>
      <Card padded={false} title="Recent runs" description="Who asked which agent to do what.">
        <QueryView query={runs}>
          {(data) => (
            <DataTable
              caption="Tool runs"
              columns={columns}
              rows={data.runs}
              rowKey={(r) => r.run_id}
              empty={
                <EmptyState icon={Play} title="No runs yet">
                  Start an agent on a tool above.
                </EmptyState>
              }
            />
          )}
        </QueryView>
      </Card>
    </div>
  );
}
