"use client";

import { Badge, KeyValues, PageHeader, StatusBadge } from "@zoiko/ui";
import { Bot } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

import { useCellQuery } from "@/lib/cell";

import { govKey } from "./logic";

export type GovernanceView = "overview" | "approvals" | "signers" | "review" | "permissions" | "limits" | "monitoring" | "daara" | "setup";

const FLEET: { id: GovernanceView; label: string; href: string }[] = [
  { id: "overview", label: "Overview", href: "/admin/agents/governance" },
  { id: "approvals", label: "Approvals", href: "/admin/agents/governance/approvals" },
  { id: "signers", label: "Signers", href: "/admin/agents/governance/signers" },
  // the Access readiness agent is the one agent for this review (adr-two-implementations-of-wf-001); its home lists the proposals
  { id: "review", label: "Review queue", href: "/admin/agents/readiness" },
];
const PER_AGENT: { id: GovernanceView; label: string; path: string }[] = [
  { id: "setup", label: "Set up", path: "setup" },
  { id: "permissions", label: "Permissions", path: "permissions" },
  { id: "monitoring", label: "Monitoring", path: "monitoring" },
  { id: "daara", label: "Access readiness agent", path: "daara" },
];

/** One adaptive workspace of five pages (section 12): the same navigation everywhere, the current page marked for assistive technology. */
export function GovernanceNav({ current, agentId }: { current: GovernanceView; agentId?: string }) {
  const overview = useCellQuery(govKey("overview"), (a) => a.agentGovernance.overview());
  const agent = useCellQuery(["admin", "agents", agentId], (a) => a.agents.get(agentId as string), { enabled: Boolean(agentId) });
  // only what applies here: no signers when one person approves alone, the access readiness page only for that kind of agent
  const alone = Boolean(overview.data?.can_approve_alone);
  const readiness = Boolean(agent.data?.allowed_tools.includes("read_mandate_metadata"));
  const items = [
    ...FLEET.filter((f) => f.id !== "signers" || !alone || current === "signers").map((f) => ({ ...f })),
    ...(agentId
      ? PER_AGENT.filter((p) => p.id !== "daara" || readiness || current === "daara").map((p) => ({ id: p.id, label: p.label, href: `/admin/agents/governance/${agentId}/${p.path}` }))
      : []),
  ];
  return (
    <nav aria-label="Agent governance" className="mb-5">
      <ul className="flex flex-wrap gap-1 border-b border-border">
        {items.map((i) => (
          <li key={i.id}>
            <Link
              href={i.href}
              aria-current={i.id === current ? "page" : undefined}
              className={`-mb-px inline-flex min-h-11 items-center border-b-2 px-3 text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-brand-500 ${
                i.id === current ? "border-brand-600 text-brand-700" : "border-transparent text-ink-muted hover:text-ink"
              }`}
            >
              {i.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** The agent this page is about: name, state, sponsor and region come from the server, never from the page. */
export function AgentGovernanceHeader({ agentId, title, description, actions, view }: { agentId: string; title: string; description: ReactNode; actions?: ReactNode; view: GovernanceView }) {
  const agent = useCellQuery(["admin", "agents", agentId], (a) => a.agents.get(agentId));
  const a = agent.data;
  return (
    <>
      <PageHeader
        icon={Bot}
        title={a ? `${a.agent_name}: ${title}` : title}
        description={description}
        actions={actions}
        breadcrumbs={[
          { label: "Agents & tools", href: "/admin/agents" },
          { label: "Governance", href: "/admin/agents/governance" },
          { label: a?.agent_name ?? "Agent" },
        ]}
        meta={
          a ? (
            <span className="flex flex-wrap items-center gap-2">
              <StatusBadge state={a.status} kind="Agent status" />
              <Badge size="xs">{a.blueprint_id}@{a.blueprint_version}</Badge>
            </span>
          ) : undefined
        }
      />
      {a ? (
        <div className="mb-4">
          <KeyValues
            columns={4}
            items={[
              ["Agent ID", <span key="id" className="font-mono text-xs">{a.agent_principal_id}</span>],
              ["Sponsor", a.sponsor_principal_id ? <span key="s" className="font-mono text-xs">{a.sponsor_principal_id}</span> : "None: it cannot run"],
              ["Tools it may ever use", a.allowed_tools.length ? a.allowed_tools.join(", ") : "None"],
              ["Security revision", String(a.security_revision)],
            ]}
          />
        </div>
      ) : null}
      <GovernanceNav current={view} agentId={agentId} />
    </>
  );
}
