"use client";

import { LockedButton } from "@/components/plan-lock";
import type { AgentItem, AgentStatus } from "@zoiko/api-client";
import { Badge, Button, Card, CopyId, DataTable, EmptyState, StatusBadge, type Column } from "@zoiko/ui";
import { Bot, CircleCheck, FilePen, Layers, PauseCircle, Plus } from "lucide-react";
import { useState } from "react";

import { QueryView, useCellQuery } from "@/lib/cell";
import { UserText } from "@/lib/user-text";

import { AgentDetailPanel } from "./agent-detail";
import { RegisterApiClientDialog } from "./api-agent";
import { RegisterAgentDialog } from "./register-agent-dialog";
import { Avatar, RegistryFooter, RegistryToolbar, Stat, StatRow } from "./registry-parts";
import { AGENTS_KEY } from "./shared";

const STATUS_OPTIONS = [
  { id: "", label: "All statuses" },
  ...(["DRAFT", "PENDING_APPROVAL", "ACTIVE", "SUSPENDED", "REVOKED", "RETIRED"] as AgentStatus[]).map((s) => ({
    id: s,
    label: s.replace("_", " ").toLowerCase().replace(/^\w/, (c) => c.toUpperCase()),
  })),
];

export function AgentsSection({ onViewMandates }: { onViewMandates?: () => void }) {
  // One unfiltered list: the counts, the status filter and the search all read the same real rows.
  const agents = useCellQuery([...AGENTS_KEY, ""], (api) => api.agents.list(undefined));
  const [status, setStatus] = useState("");
  const [search, setSearch] = useState("");
  const [creating, setCreating] = useState(false);
  const [apiClient, setApiClient] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const all = agents.data?.items ?? [];
  const term = search.trim().toLowerCase();
  const rows = all.filter(
    (a) => (!status || a.status === status) && (!term || a.agent_name.toLowerCase().includes(term) || a.agent_principal_id.toLowerCase().startsWith(term)),
  );
  const count = (s: AgentStatus) => all.filter((a) => a.status === s).length;
  // Each chip says how many agents it holds, so an empty state is visible before it is chosen.
  const chips = STATUS_OPTIONS.map((o) => ({ ...o, count: o.id ? count(o.id as AgentStatus) : all.length }));

  const columns: Column<AgentItem>[] = [
    {
      key: "name",
      header: "Agent",
      pinned: true,
      render: (a) => (
        <span className="inline-flex items-center gap-3">
          <Avatar name={a.agent_name} />
          <span className="inline-flex flex-col">
            <span className="font-semibold">
              <UserText>{a.agent_name}</UserText>
            </span>
            <span className="font-mono text-2xs text-ink-subtle">{a.agent_principal_id.slice(0, 8)}…</span>
          </span>
        </span>
      ),
      sortValue: (a) => a.agent_name,
    },
    { key: "provider", header: "Model", render: (a) => <span className="text-sm">{a.model_provider}</span>, sortValue: (a) => a.model_provider },
    {
      key: "blueprint",
      header: "Blueprint",
      render: (a) => (
        <span className="font-mono text-xs">
          {a.blueprint_id}@{a.blueprint_version}
        </span>
      ),
    },
    { key: "status", header: "Status", render: (a) => <StatusBadge state={a.status} kind="Agent status" size="xs" />, sortValue: (a) => a.status },
    { key: "tools", header: "Tools", align: "end", render: (a) => <span className="tabular inline-flex min-w-7 justify-center rounded-full bg-sunken px-2 py-0.5 text-xs font-semibold text-ink">{a.allowed_tools.length}</span>, sortValue: (a) => a.allowed_tools.length },
    {
      key: "kind",
      header: "Kind",
      render: (a) =>
        a.parent_agent_id ? (
          <Badge size="xs" tone="info">
            Sub-agent
          </Badge>
        ) : (
          <Badge size="xs">Agent</Badge>
        ),
      defaultHidden: true,
    },
    { key: "sponsor", header: "Sponsor", render: (a) => (a.sponsor_principal_id ? <CopyId value={a.sponsor_principal_id} label="sponsor" /> : "—"), defaultHidden: true },
    { key: "rev", header: "Security revision", render: (a) => <span className="tabular">{a.security_revision}</span>, defaultHidden: true },
    {
      key: "inspect",
      header: "Action",
      align: "end",
      render: (a) => (
        <Button size="xs" variant="secondary" onPress={() => setSelected(a.agent_principal_id)}>
          Inspect agent
        </Button>
      ),
    },
  ];

  return (
    <div className="space-y-4">
      <Card
        padded={false}
        title="Agent registry"
        description="Discovered is not registered, and registered is not authorized."
        actions={
          <div className="flex flex-wrap gap-2">
            <LockedButton size="sm" icon={<Plus aria-hidden className="size-4" />} onPress={() => setCreating(true)}>
              Register agent
            </LockedButton>
            <Button size="sm" variant="secondary" onPress={() => setApiClient(true)}>
              Register API client
            </Button>
            {onViewMandates ? (
              <Button size="sm" variant="secondary" onPress={onViewMandates}>
                View mandates
              </Button>
            ) : null}
          </div>
        }
      >
        <QueryView query={agents}>
          {() => (
            <div>
              <StatRow>
                <Stat value={all.length} label="Total agents" icon={Layers} tone="info" />
                <Stat value={count("ACTIVE")} label="Active" icon={CircleCheck} tone="ok" of={all.length} />
                <Stat value={count("SUSPENDED")} label="Suspended" icon={PauseCircle} tone="warn" of={all.length} />
                <Stat value={count("DRAFT")} label="Draft" icon={FilePen} tone="neutral" of={all.length} />
              </StatRow>
              <p className="px-3 pb-3 text-xs text-ink-subtle sm:px-4">
                Each agent has its own identity, credentials, audit trail and kill switch, even when one person sponsors several. An agent with no container image proves itself with a key: register its API client first, then the agent.
              </p>
              <RegistryToolbar
                search={search}
                onSearch={setSearch}
                searchLabel="Search agents"
                placeholder="Search agent name or ID"
                filterLabel="Filter by status"
                filter={status}
                onFilter={setStatus}
                options={chips}
              />
              <DataTable
                caption="Agents"
                columns={columns}
                rows={rows}
                rowKey={(a) => a.agent_principal_id}
                onRowAction={(a) => setSelected(a.agent_principal_id)}
                selectedKey={selected}
                empty={
                  all.length ? (
                    <EmptyState icon={Bot} title="No agent matches" compact>
                      Change the search or the status filter.
                    </EmptyState>
                  ) : (
                    <EmptyState
                      icon={Bot}
                      title="No agents registered"
                      action={
                        <LockedButton size="sm" onPress={() => setCreating(true)}>
                          Register agent
                        </LockedButton>
                      }
                    >
                      Register an agent after you have a blueprint release and the tools it may use. An agent without a container image (such as the access readiness agent) needs an API client registered and approved first: use Register API client, then make the release from it.
                    </EmptyState>
                  )
                }
              />
              <RegistryFooter>
                {rows.length} of {all.length} {all.length === 1 ? "agent" : "agents"}
                {count("SUSPENDED") ? ` · ${count("SUSPENDED")} suspended` : ""}
              </RegistryFooter>
            </div>
          )}
        </QueryView>
      </Card>
      {selected ? <AgentDetailPanel agentId={selected} onClose={() => setSelected(null)} /> : null}
      <RegisterApiClientDialog isOpen={apiClient} onClose={() => setApiClient(false)} />
      <RegisterAgentDialog isOpen={creating} onClose={() => setCreating(false)} onCreated={(id) => setSelected(id)} />
    </div>
  );
}
