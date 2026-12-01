"use client";

import { Banner, PageHeader, Tabs, buttonClass } from "@zoiko/ui";
import Link from "next/link";
import { useState } from "react";

import { AgentsSection } from "./agents";
import { BlueprintsSection } from "./blueprints";
import { BuildsSection } from "./builds";
import { AuthorityNotice } from "./pickers";
import { ToolsSection } from "./tools";

type Tab = "agents" | "blueprints" | "builds" | "tools";

export function AgentsPage() {
  const [tab, setTab] = useState<Tab>("agents");
  return (
    <>
      <PageHeader
        title="Agents & tools"
        description="The access readiness agent, the API client it is built from, its release and its tools. An agent is an identity with accountable people behind it, not a user account."
        actions={
          <Link className={buttonClass("secondary", "md")} href="/admin/agents/governance">
            Governance &amp; monitoring
          </Link>
        }
      />
      <div className="space-y-4">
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
          label="Agents and tools"
          selectedTab={tab}
          onSelectionChange={(id) => setTab(id as Tab)}
          tabs={[
            { id: "agents", label: "Agents", content: <AgentsSection /> },
            { id: "builds", label: "Builds", content: <BuildsSection /> },
            { id: "blueprints", label: "Blueprints", content: <BlueprintsSection /> },
            { id: "tools", label: "Tools", content: <ToolsSection /> },
          ]}
        />
      </div>
    </>
  );
}
