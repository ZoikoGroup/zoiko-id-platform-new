"use client";

import { Banner, PageHeader, Tabs, buttonClass } from "@zoiko/ui";
import { UserRound } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";

import { MandatesSection } from "../mandates/mandates-page";
import { AgentsSection } from "./agents";
import { BlueprintsSection } from "./blueprints";
import { BuildsSection } from "./builds";
import { AuthorityNotice } from "./pickers";
import { RegistersSection } from "./registers";
import { ToolRunsSection } from "./tool-runs";
import { ToolsSection } from "./tools";

type Tab = "agents" | "mandates" | "blueprints" | "builds" | "tools" | "bills" | "run";
const TABS: Tab[] = ["agents", "mandates", "blueprints", "builds", "tools", "bills", "run"];

/** Agents and mandates in one place: who the agent is, and what it has been handed. Builds, blueprints and tools stay as the other tabs. */
export function AgentsPage({ initialTab = "agents" }: { initialTab?: Tab }) {
  // `?tab=tools` opens a tab directly (the guided Create agent page links here).
  const asked = useSearchParams().get("tab") as Tab | null;
  const [tab, setTab] = useState<Tab>(asked && TABS.includes(asked) ? asked : initialTab);
  return (
    <>
      <PageHeader
        icon={UserRound}
        title="Agents & Mandates"
        description="Identify the agent. Verify the grantor. Constrain the action. Prove the outcome."
        actions={
          <div className="flex flex-wrap gap-2">
            <Link className={buttonClass("primary", "md")} href="/admin/agents/new">
              Create agent (guided)
            </Link>
            <Link className={buttonClass("secondary", "md")} href="/admin/agents/governance">
              Governance &amp; monitoring
            </Link>
          </div>
        }
      />
      <Banner tone="info" title="New here? Use the guided page">
        <strong>Create agent (guided)</strong> asks only for a name and its tools, then takes you through each step with one button: the agent&apos;s own key, its release, the
        approvals and the switch-on. The tabs below are the same records, for looking things up or doing a step by hand.
      </Banner>
      <div className="space-y-3">
        <Banner tone="warn" title="An agent is not authority">
          An agent identity is not a grant of authority, and no agent may authorize itself.
        </Banner>
        <AuthorityNotice needs={["machine.tool.manage", "machine.build.register", "machine.build.manage", "machine.blueprint.manage", "machine.agent.manage"]} what="register tools, blueprints and agents" />
        <Banner tone="info" title="Access readiness agent">
          Start here. A reference agent that checks mandate metadata and proposes reviews for a person. It cannot change access, and it is off unless your environment turns it on. It runs without a container, so its identity is an API client: the step-by-step page walks you through the client, the release and the agent in the right order.{" "}
          <Link className="font-medium underline" href="/admin/agents/readiness/start">
            Set it up step by step
          </Link>{" "}
          or{" "}
          <Link className="font-medium underline" href="/admin/agents/readiness">
            open access readiness
          </Link>
          .
        </Banner>
      </div>
      <div className="mt-4">
        <Tabs
          label="Agents and mandates"
          selectedTab={tab}
          onSelectionChange={(id) => setTab(id as Tab)}
          tabs={[
            { id: "agents", label: "Agents", content: <AgentsSection onViewMandates={() => setTab("mandates")} /> },
            { id: "mandates", label: "Mandates", content: <MandatesSection onViewAgents={() => setTab("agents")} /> },
            { id: "builds", label: "Builds", content: <BuildsSection /> },
            { id: "blueprints", label: "Blueprints", content: <BlueprintsSection /> },
            { id: "tools", label: "Tools", content: <ToolsSection /> },
            { id: "bills", label: "Bills", content: <RegistersSection /> },
            { id: "run", label: "Run a tool", content: <ToolRunsSection /> },
          ]}
        />
      </div>
    </>
  );
}
