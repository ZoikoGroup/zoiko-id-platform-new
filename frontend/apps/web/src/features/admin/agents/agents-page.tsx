"use client";

import { Banner, PageHeader, Tabs, buttonClass } from "@zoiko/ui";
import {
  ArrowRight,
  Blocks,
  Bot,
  FileCheck2,
  Fingerprint,
  Hammer,
  Play,
  Receipt,
  Scale,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  UserRound,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState, type ReactNode } from "react";

import { useCellQuery } from "@/lib/cell";

import { MANDATES_KEY } from "../mandates/mandate-status";
import { MandatesSection } from "../mandates/mandates-page";
import { AgentsSection } from "./agents";
import { BlueprintsSection } from "./blueprints";
import { BuildsSection } from "./builds";
import { AuthorityNotice } from "./pickers";
import { RegistersSection } from "./registers";
import { AGENTS_KEY } from "./shared";
import { ToolRunsSection } from "./tool-runs";
import { ToolsSection } from "./tools";

type Tab = "agents" | "mandates" | "blueprints" | "builds" | "tools" | "bills" | "run";
const TABS: Tab[] = ["agents", "mandates", "blueprints", "builds", "tools", "bills", "run"];

/** The four promises in the page's subtitle, each as a step, with where on this page it is kept. */
const PILLARS: { icon: LucideIcon; title: string; text: string }[] = [
  { icon: Fingerprint, title: "Identify the agent", text: "Every agent has its own identity, key and kill switch." },
  { icon: ShieldCheck, title: "Verify the grantor", text: "A person with the right grant hands out authority, never the agent itself." },
  { icon: SlidersHorizontal, title: "Constrain the action", text: "A mandate fixes the tools, the budget and the end date." },
  { icon: FileCheck2, title: "Prove the outcome", text: "Every run leaves a receipt that names who asked and what was done." },
];

function HowItWorks() {
  return (
    <ol aria-label="How agents and mandates work" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {PILLARS.map((p, i) => (
        <li key={p.title} className="relative flex gap-3 rounded-card border border-border bg-surface p-4 shadow-card">
          <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-600">
            <p.icon className="size-5" />
          </span>
          <div className="min-w-0">
            <p className="text-2xs font-semibold uppercase tracking-wider text-ink-subtle">Step {i + 1}</p>
            <h3 className="text-sm font-semibold leading-snug text-ink">{p.title}</h3>
            <p className="mt-1 text-xs leading-relaxed text-ink-muted">{p.text}</p>
          </div>
        </li>
      ))}
    </ol>
  );
}

/** The two ways in: a new person is pointed at the guided page, and the reference agent has its own set-up. */
function StartCards() {
  return (
    <div className="grid gap-3 lg:grid-cols-2">
      <section className="relative overflow-hidden rounded-card bg-gradient-to-br from-brand-600 to-brand-900 p-5 text-on-brand shadow-pop">
        <span aria-hidden className="pointer-events-none absolute -end-10 -top-10 size-40 rounded-full bg-white/10" />
        <span aria-hidden className="pointer-events-none absolute -bottom-16 end-12 size-36 rounded-full bg-white/5" />
        <div className="relative">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-2.5 py-1 text-2xs font-semibold uppercase tracking-wider">
            <Sparkles aria-hidden className="size-3.5" />
            New here?
          </span>
          <h2 className="mt-3 font-display text-xl font-bold leading-snug">Create an agent, one step at a time</h2>
          <p className="mt-1.5 max-w-md text-sm text-white/80">
            Give it a name and its tools. We take you through its own key, its release, the approvals and the switch-on, with one button for each.
          </p>
          <Link
            href="/admin/agents/new"
            className="mt-4 inline-flex h-10 items-center gap-2 rounded-control bg-white px-4 text-sm font-semibold text-brand-700 shadow-card transition-transform hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-brand-700"
          >
            Create agent (guided)
            <ArrowRight aria-hidden className="size-4" />
          </Link>
        </div>
      </section>

      <section className="flex flex-col rounded-card border border-border bg-surface p-5 shadow-card">
        <div className="flex items-start gap-3">
          <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-ok-bg text-ok-fg">
            <Bot className="size-5" />
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-base font-bold text-ink">Access readiness agent</h2>
              <span className="rounded-full bg-sunken px-2 py-0.5 text-2xs font-semibold uppercase tracking-wider text-ink-muted">Reference agent</span>
            </div>
            <p className="mt-1 text-sm text-ink-muted">
              Checks mandate metadata and proposes reviews for a person. It cannot change access, and it is off unless your environment turns it on. Its identity is an API client.
            </p>
          </div>
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          <Link className={buttonClass("secondary", "md")} href="/admin/agents/readiness/start">
            Set it up step by step
          </Link>
          <Link className={buttonClass("ghost", "md")} href="/admin/agents/readiness">
            Open access readiness
          </Link>
        </div>
      </section>
    </div>
  );
}

function TabLabel({ icon: Icon, children }: { icon: LucideIcon; children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <Icon aria-hidden className="size-4" />
      {children}
    </span>
  );
}

/** Agents and mandates in one place: who the agent is, and what it has been handed. Builds, blueprints and tools stay as the other tabs. */
export function AgentsPage({ initialTab = "agents" }: { initialTab?: Tab }) {
  // `?tab=tools` opens a tab directly (the guided Create agent page links here).
  const asked = useSearchParams().get("tab") as Tab | null;
  const [tab, setTab] = useState<Tab>(asked && TABS.includes(asked) ? asked : initialTab);

  // The same queries the two registries run, so the tab counts cost nothing extra: the answers are shared.
  const agents = useCellQuery([...AGENTS_KEY, ""], (api) => api.agents.list(undefined));
  const mandates = useCellQuery([...MANDATES_KEY, "list", "all"], (api) => api.mandates.list({}));
  const agentCount = agents.data?.items.length;
  const mandateCount = mandates.data?.items.length;

  return (
    <>
      <PageHeader
        icon={UserRound}
        title="Agents & Mandates"
        description="Identify the agent. Verify the grantor. Constrain the action. Prove the outcome."
        actions={
          <div className="flex flex-wrap gap-2">
            <Link className={buttonClass("secondary", "md")} href="/admin/agents/controls">
              Agent controls &amp; mandate confirmation
            </Link>
            <Link className={buttonClass("secondary", "md")} href="/admin/agents/governance">
              Governance &amp; monitoring
            </Link>
          </div>
        }
      />
      <div className="space-y-4">
        <HowItWorks />
        <StartCards />
        <Banner tone="warn" title="An agent is not authority">
          An agent identity is not a grant of authority, and no agent may authorize itself.
        </Banner>
        <AuthorityNotice needs={["machine.tool.manage", "machine.build.register", "machine.build.manage", "machine.blueprint.manage", "machine.agent.manage"]} what="register tools, blueprints and agents" />
      </div>
      <div className="mt-6">
        <Tabs
          label="Agents and mandates"
          selectedTab={tab}
          onSelectionChange={(id) => setTab(id as Tab)}
          tabs={[
            { id: "agents", label: <TabLabel icon={Bot}>Agents</TabLabel>, count: agentCount, content: <AgentsSection onViewMandates={() => setTab("mandates")} /> },
            { id: "mandates", label: <TabLabel icon={Scale}>Mandates</TabLabel>, count: mandateCount, content: <MandatesSection onViewAgents={() => setTab("agents")} /> },
            { id: "builds", label: <TabLabel icon={Hammer}>Builds</TabLabel>, content: <BuildsSection /> },
            { id: "blueprints", label: <TabLabel icon={Blocks}>Blueprints</TabLabel>, content: <BlueprintsSection /> },
            { id: "tools", label: <TabLabel icon={Wrench}>Tools</TabLabel>, content: <ToolsSection /> },
            { id: "bills", label: <TabLabel icon={Receipt}>Bills</TabLabel>, content: <RegistersSection /> },
            { id: "run", label: <TabLabel icon={Play}>Run a tool</TabLabel>, content: <ToolRunsSection /> },
          ]}
        />
      </div>
    </>
  );
}
