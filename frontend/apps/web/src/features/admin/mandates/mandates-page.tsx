"use client";

import { LockedButton } from "@/components/plan-lock";
import type { Mandate, MandateStatus } from "@zoiko/api-client";
import { Badge, Banner, Button, Card, CopyId, DataTable, DateTime, EmptyState, ListEmpty, StatusBadge, humanize, type Column } from "@zoiko/ui";
import { CircleCheck, Hourglass, Layers, PauseCircle, Plus, Scale } from "lucide-react";
import { useState } from "react";

import { QueryView, useCellQuery } from "@/lib/cell";

import { Avatar, RegistryFooter, RegistryToolbar, Stat, StatRow } from "../agents/registry-parts";
import { AGENTS_KEY, BLUEPRINTS_KEY, BUILDS_KEY, TOOLS_KEY } from "../agents/shared";
import { ScopeList, UUID_RE, useMe } from "../authority/shared";
import { CreateMandateDialog, type MandatePrefill } from "./create-mandate";
import { executorScope, prefillFor } from "./executor-scope";
import { MandateDetail } from "./mandate-detail";
import { MANDATES_KEY, StatusChangeDialog, allowedMoves, budgetSummary, type Move } from "./mandate-status";
import { mandateProblems, toolRows, type CoverageState, type ToolRow } from "./tool-coverage";

const COVERAGE_BADGE: Record<CoverageState, { tone: "ok" | "warn" | "danger" | "neutral"; text: string }> = {
  ready: { tone: "ok", text: "Ready" },
  needs_mandate: { tone: "warn", text: "Needs a mandate" },
  cannot_run: { tone: "danger", text: "Cannot run" },
  tool_off: { tone: "neutral", text: "Tool off" },
};

const STATUSES: MandateStatus[] = ["PENDING_APPROVAL", "ACTIVE", "PAUSED", "EXHAUSTED", "COMPLETED", "EXPIRED", "REVOKED"];
const STATUS_OPTIONS = [{ id: "", label: "All statuses" }, ...STATUSES.map((s) => ({ id: s, label: humanize(s) }))];

/** Mandates, as the second tab of Agents & Mandates: bounded, budgeted authority handed from a grant to an executor. */
export function MandatesSection({ onViewAgents }: { onViewAgents?: () => void }) {
  const [status, setStatus] = useState("");
  const [executor, setExecutor] = useState("");
  const executorId = UUID_RE.test(executor.trim()) ? executor.trim() : undefined;
  const q = { status: (status || undefined) as MandateStatus | undefined, executor_principal_id: executorId };
  const mandates = useCellQuery([...MANDATES_KEY, "list", q], (api) => api.mandates.list(q));
  // The counts always cover every mandate, whatever the table is filtered to.
  const everything = useCellQuery([...MANDATES_KEY, "list", "all"], (api) => api.mandates.list({}));
  const total = everything.data?.items ?? [];
  const count = (s: MandateStatus) => total.filter((m) => m.status === s).length;
  // Each chip says how many mandates it holds, whatever the table is filtered to.
  const chips = STATUS_OPTIONS.map((o) => ({ ...o, count: o.id ? count(o.id as MandateStatus) : total.length }));

  // Creating a mandate hands out company money, so it needs a grant of its own (`mandate.create`) that administration
  // does not include. Offer the button only to someone who holds one; the cell refuses everyone else.
  const me = useMe();
  const myGrants = useCellQuery(["authority", "grants", "can-create-mandate", me], (api) =>
    api.authority.grants({ status: "ACTIVE", grantee_principal_id: me, limit: 200 }),
  );
  // Shown unless we positively know this person holds no such grant: a slow or failed lookup must never hide it.
  const known = Boolean(me) && myGrants.isSuccess;
  const cannotCreate = known && !(myGrants.data?.items ?? []).some((g) => g.actions === null || g.actions.includes("mandate.create"));
  const canCreate = !cannotCreate;

  // Every agent and tool it holds, with what a call would meet today: the same rules the platform applies when the agent calls the tool.
  const agents = useCellQuery(AGENTS_KEY, (api) => api.agents.list());
  const tools = useCellQuery(TOOLS_KEY, (api) => api.agents.tools());
  const builds = useCellQuery(BUILDS_KEY, (api) => api.agents.builds());
  const releases = useCellQuery(BLUEPRINTS_KEY, (api) => api.agents.blueprints());
  const agentList = agents.data?.items ?? [];
  const toolList = tools.data?.items ?? [];
  const buildList = builds.data?.items ?? [];
  const releaseList = releases.data?.items ?? [];
  const rowsByTool = toolRows(agentList, toolList, buildList, releaseList, total);
  const nameOf = (id: string) => agentList.find((a) => a.agent_principal_id === id)?.agent_name;

  const [picked, setPicked] = useState<Mandate | null>(null);
  const [creating, setCreating] = useState<MandatePrefill | true | false>(false);

  /** A mandate for exactly this agent and tool: its action, the tool, and the resource the tool works on. */
  function mandateFor(r: ToolRow) {
    const scope = executorScope(r.agent.agent_principal_id, agentList, toolList);
    setCreating(scope ? { executor: r.agent.agent_principal_id, ...prefillFor(scope, r.toolId) } : true);
  }
  const [move, setMove] = useState<{ mandate: Mandate; move: Move } | null>(null);

  const rows = mandates.data?.items ?? [];
  // Prefer the freshest list row; fall back to the picked object (e.g. just created, or filtered out).
  const selected = rows.find((m) => m.mandate_id === picked?.mandate_id) ?? picked;

  const columns: Column<Mandate>[] = [
    { key: "id", header: "Mandate", pinned: true, render: (m) => <span className="font-mono text-xs font-semibold" title={m.mandate_id}>{m.mandate_id.slice(0, 8)}…{m.mandate_id.slice(-4)}</span> }, // plain text: the first column is already a row button, and a copy button inside it is invalid HTML,
    {
      key: "executor",
      header: "Executor",
      render: (m) => {
        const name = nameOf(m.executor_principal_id);
        return name ? (
          <span className="inline-flex items-center gap-2.5">
            <Avatar name={name} size="sm" />
            <span className="text-sm font-medium text-ink">{name}</span>
          </span>
        ) : (
          <CopyId value={m.executor_principal_id} label="executor" />
        );
      },
    },
    { key: "actions", header: "Actions", render: (m) => <ScopeList values={m.allowed_actions.slice(0, 3)} /> },
    { key: "budget", header: "Budget", render: (m) => <span className="tabular inline-flex rounded-md bg-sunken px-2 py-0.5 font-mono text-xs text-ink">{budgetSummary(m)}</span> },
    { key: "status", header: "Status", render: (m) => <StatusBadge state={m.status} kind="Mandate" size="xs" />, sortValue: (m) => m.status },
    {
      key: "problems",
      header: "Will it work?",
      render: (m) => {
        if (m.status !== "ACTIVE" && m.status !== "PENDING_APPROVAL" && m.status !== "PAUSED") return <span className="text-xs text-ink-subtle">-</span>;
        const problems = mandateProblems(m, agentList, toolList, buildList, releaseList);
        return problems.length ? (
          <span className="text-xs text-danger-fg">{problems.join("; ")}</span>
        ) : (
          <Badge size="xs" tone="ok">
            Yes
          </Badge>
        );
      },
    },
    { key: "until", header: "Valid until", render: (m) => <DateTime value={m.valid_to} />, sortValue: (m) => m.valid_to },
    { key: "represented", header: "On behalf of", render: (m) => <CopyId value={m.represented_principal_id} label="represented principal" />, defaultHidden: true },
    { key: "grant", header: "Source grant", render: (m) => <CopyId value={m.authority_grant_id} label="source grant" />, defaultHidden: true },
    {
      key: "row-actions",
      header: "Action",
      align: "end",
      render: (m) => (
        <div className="flex justify-end gap-1.5">
          <Button size="xs" variant="secondary" onPress={() => setPicked(m)}>
            Inspect mandate
          </Button>
          {allowedMoves(m.status).map((mv) => (
            <Button key={mv} size="xs" variant={mv === "revoke" ? "danger-outline" : "secondary"} onPress={() => setMove({ mandate: m, move: mv })}>
              {humanize(mv)}
            </Button>
          ))}
        </div>
      ),
    },
  ];

  const filtered = Boolean(status || executorId);

  return (
    <div className="space-y-4">
      {cannotCreate ? (
        <Banner tone="info" title="You can review and switch mandates on or off, but not create them">
          Creating a mandate needs a spending grant that includes <strong>Give someone a spending limit</strong>. Ask the owner to issue you one under
          Authority, or ask the person who holds one to create it. You can then activate, pause or revoke it here.
        </Banner>
      ) : null}
      {rowsByTool.length ? (
        <Card
          padded={false}
          title="Agents and their tools"
          description="What each agent can do with each of its tools today, by the same rules the platform applies when it calls one. A mandate lets an agent act for a person or the company, and some tools always need one."
        >
          <DataTable
            caption="Agents and their tools"
            columns={[
              { key: "agent", header: "Agent", pinned: true, render: (r: ToolRow) => <span className="text-sm font-medium text-ink">{r.agent.agent_name}</span> },
              {
                key: "kind",
                header: "Runs as",
                render: (r: ToolRow) => <span className="text-xs text-ink-muted">{r.kind === "api" ? "Key (API)" : r.kind === "image" ? "Container image" : "Unknown"}</span>,
              },
              {
                key: "tool",
                header: "Tool",
                render: (r: ToolRow) => (
                  <span className="font-mono text-xs">
                    {r.toolId}
                    {r.tool ? <span className="ml-1 text-ink-subtle">risk {r.tool.default_risk_class}</span> : null}
                  </span>
                ),
              },
              {
                key: "state",
                header: "Today",
                render: (r: ToolRow) => (
                  <div className="space-y-0.5">
                    <Badge size="xs" tone={COVERAGE_BADGE[r.coverage.state].tone}>
                      {COVERAGE_BADGE[r.coverage.state].text}
                    </Badge>
                    <p className="text-xs text-ink-muted">{r.coverage.text}</p>
                  </div>
                ),
              },
              {
                key: "act",
                header: "Action",
                align: "end",
                render: (r: ToolRow) =>
                  canCreate && r.coverage.offerMandate ? (
                    <Button size="xs" variant={r.coverage.state === "needs_mandate" ? "primary" : "secondary"} onPress={() => mandateFor(r)}>
                      Create mandate
                    </Button>
                  ) : null,
              },
            ]}
            rows={rowsByTool}
            rowKey={(r: ToolRow) => `${r.agent.agent_principal_id}:${r.toolId}`}
          />
        </Card>
      ) : null}
      <Card
        padded={false}
        title="Mandate registry"
        description="Bounded, budgeted authority handed from a grant to an executor, and never more than the grant allows."
        actions={
          <div className="flex flex-wrap gap-2">
            {canCreate ? (
              <LockedButton size="sm" icon={<Plus aria-hidden className="size-4" />} onPress={() => setCreating(true)}>
                Create mandate
              </LockedButton>
            ) : null}
            {onViewAgents ? (
              <Button size="sm" variant="secondary" onPress={onViewAgents}>
                View agents
              </Button>
            ) : null}
          </div>
        }
      >
        <StatRow>
          <Stat value={total.length} label="Total mandates" icon={Layers} tone="info" />
          <Stat value={count("ACTIVE")} label="Active" icon={CircleCheck} tone="ok" of={total.length} />
          <Stat value={count("PENDING_APPROVAL")} label="Pending approval" icon={Hourglass} tone="warn" of={total.length} />
          <Stat value={count("PAUSED")} label="Paused" icon={PauseCircle} tone="neutral" of={total.length} />
        </StatRow>
        <p className="px-3 pb-3 text-xs text-ink-subtle sm:px-4">
          Owners and administrators can switch on, pause or revoke any mandate; the person who runs or created one can pause it, and its creator can revoke it.
        </p>
        <RegistryToolbar
          search={executor}
          onSearch={setExecutor}
          searchLabel="Executor principal ID"
          placeholder="Search by executor ID"
          filterLabel="Filter by status"
          filter={status}
          onFilter={setStatus}
          options={chips}
        />
        {executor.trim() && !executorId ? <p className="px-3 pb-2 text-xs text-ink-subtle sm:px-4">Enter a full principal UUID to filter by executor.</p> : null}
        <QueryView query={mandates}>
          {(data) => (
            <>
              <DataTable
                caption="Mandates"
                columns={columns}
                rows={data.items}
                rowKey={(m) => m.mandate_id}
                onRowAction={setPicked}
                selectedKey={picked?.mandate_id ?? null}
                empty={
                  filtered ? (
                    <ListEmpty
                      reason="filtered"
                      noun="mandates"
                      onClearFilters={() => {
                        setStatus("");
                        setExecutor("");
                      }}
                    />
                  ) : (
                    <EmptyState icon={Scale} title="No mandates yet">
                      {canCreate
                        ? "Press Create mandate to hand part of your spending grant to an agent, a service or a colleague, with a budget and an end date."
                        : "Nobody has created a mandate yet. Once someone with a spending grant creates one, it appears here for you to switch on."}
                    </EmptyState>
                  )
                }
              />
              <RegistryFooter>
                {data.items.length} {data.items.length === 1 ? "mandate" : "mandates"}
                {filtered ? ` shown of ${total.length}` : ""}
              </RegistryFooter>
            </>
          )}
        </QueryView>
      </Card>

      {selected ? (
        <MandateDetail mandate={selected} onClose={() => setPicked(null)} onMove={(mv) => setMove({ mandate: selected, move: mv })} />
      ) : null}
      {creating ? (
        <CreateMandateDialog
          prefill={creating === true ? undefined : creating}
          onClose={() => setCreating(false)}
          onCreated={(m) => {
            setCreating(false);
            setPicked(m);
          }}
        />
      ) : null}
      {move ? <StatusChangeDialog mandate={move.mandate} move={move.move} onClose={() => setMove(null)} /> : null}
    </div>
  );
}
