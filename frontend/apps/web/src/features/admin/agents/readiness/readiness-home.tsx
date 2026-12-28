"use client";

import type { AgentItem, ReadinessProposal, ReadinessSetup } from "@zoiko/api-client";
import { Badge, Banner, Button, ButtonLink, Card, DateTime, EmptyState, PageHeader, StatusBadge } from "@zoiko/ui";
import { Bot, Plus } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { newIdempotencyKey, useCellMutation, useCellQuery } from "@/lib/cell";
import { AGENTS_KEY } from "../shared";

import { LimitsCard, ScheduleStatus } from "./limits-and-schedule";
import { READINESS_KEY, RULE_TEXT, RUN_STATE_TEXT, severityTone } from "./logic";
import { NO_CHANGE_NOTICE } from "./proposal-card";
import { ReadinessQuery, WriteError } from "./shared";

/** An agent this page can set up and run: live, not a sub-agent, built from the access readiness description (the server refuses any other) and holding both read tools. */
export const canCheckReadiness = (a: AgentItem): boolean =>
  a.blueprint_id === "daara" && a.status !== "RETIRED" && a.status !== "REVOKED" && !a.parent_agent_id && ["read_mandate_metadata", "read_agent_identity_status"].every((t) => a.allowed_tools.includes(t));

const NEXT_STEP: Record<ReadinessSetup["status"], string> = {
  DRAFT: "Next: open the setup, choose what it checks and do the practice run.",
  SANDBOX_READY: "Next: open the setup and send it for approval.",
  PENDING_APPROVAL: "Waiting: another person has to approve the setup.",
  APPROVED: "Ready: press Run now.",
  PAUSED: "Paused: open the setup to resume it.",
};

/** How many of today's runs this agent has used. Each agent counts its own; the number allowed is one company setting. */
function TodaysRuns({ agentId }: { agentId: string }) {
  const runs = useCellQuery([...READINESS_KEY, "runs", agentId], (api) => api.accessReadiness.runs(agentId));
  const limits = useCellQuery([...READINESS_KEY, "limits"], (api) => api.accessReadiness.limits());
  const [now] = useState(() => Date.now());
  const allowed = limits.data?.limits?.runs_per_day;
  if (!runs.data) return null;
  const used = runs.data.items.filter((r) => r.state !== "CANCELED" && now - Date.parse(r.created_at) < 86_400_000).length;
  return (
    <p className={`text-sm ${allowed != null && used >= allowed ? "font-medium text-danger-fg" : "text-ink-muted"}`}>
      {allowed == null ? `Runs in the last 24 hours: ${used} (no daily limit)` : `Runs in the last 24 hours: ${used} of ${allowed}${used >= allowed ? ". The limit is used up: raise it under Limits below, or wait." : ""}`}
    </p>
  );
}

function Runs({ agentId }: { agentId: string }) {
  const runs = useCellQuery([...READINESS_KEY, "runs", agentId], (api) => api.accessReadiness.runs(agentId));
  return (
    <ReadinessQuery query={runs} loadingRows={2}>
      {(data) =>
        data.items.length ? (
          <ul className="divide-y divide-border text-sm">
            {data.items.map((r) => (
              <li key={r.run_id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                <Link className="inline-flex min-h-11 items-center font-medium text-brand-700 underline" href={`/admin/agents/readiness/${encodeURIComponent(agentId)}/runs/${encodeURIComponent(r.run_id)}`}>
                  Run {r.run_id.slice(0, 8)}
                </Link>
                <Badge tone={r.state === "DENIED" || r.state === "FAILED" ? "danger" : r.state === "COMPLETED" ? "ok" : "neutral"}>{RUN_STATE_TEXT[r.state]}</Badge>
                <DateTime value={r.created_at} />
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-ink-muted">No runs yet.</p>
        )
      }
    </ReadinessQuery>
  );
}

function SetupRow({ s }: { s: ReadinessSetup }) {
  const run = useCellMutation((api, id: string) => api.accessReadiness.startRun(id, newIdempotencyKey()), { invalidate: [[...READINESS_KEY, "runs", s.agent_id]] });
  return (
    <Card
      title={s.display_name}
      description={`Agent ${s.agent_id.slice(0, 8)}… · region ${s.scope.home_region}`}
      actions={
        <span className="flex flex-wrap items-center gap-2">
          <StatusBadge state={s.status} kind="Setup status" />
          <ButtonLink size="lg" href={`/admin/agents/readiness/${encodeURIComponent(s.agent_id)}/setup`}>
            Open setup
          </ButtonLink>
          {s.status === "APPROVED" ? (
            <Button size="lg" variant="primary" pending={run.isPending} onPress={() => run.mutate(s.agent_id)}>
              Run now
            </Button>
          ) : null}
        </span>
      }
    >
      <p className="text-sm text-ink">{NEXT_STEP[s.status]}</p>
      <TodaysRuns agentId={s.agent_id} />
      {run.error ? <WriteError error={run.error} /> : null}
      <ScheduleStatus setup={s} />
      <h3 className="mb-1 text-xs font-semibold uppercase tracking-wider text-ink-subtle">Runs</h3>
      <Runs agentId={s.agent_id} />
    </Card>
  );
}

/** Every agent that can do this check, each with its one next step: the ones set up with their runs, then the ones still to set up. */
function Agents({ setups }: { setups: ReadinessSetup[] }) {
  const agents = useCellQuery([...AGENTS_KEY, ""], (api) => api.agents.list(undefined));
  const done = new Set(setups.map((s) => s.agent_id));
  const waiting = (agents.data?.items ?? []).filter((a) => canCheckReadiness(a) && !done.has(a.agent_principal_id));
  const finished = setups.filter((s) => s.status === "APPROVED" || s.status === "PAUSED").map((s) => s.agent_id);
  return (
    <div className="space-y-4">
      {finished.length ? (
        <ButtonLink size="lg" icon={<Plus aria-hidden className="size-4" />} href={`/admin/agents/readiness/start?skip=${finished.map(encodeURIComponent).join(",")}`}>
          Add another agent
        </ButtonLink>
      ) : null}
      {setups.map((s) => (
        <SetupRow key={s.setup_id} s={s} />
      ))}
      {waiting.map((a) => (
        <Card
          key={a.agent_principal_id}
          title={a.agent_name}
          description={`Agent ${a.agent_principal_id.slice(0, 8)}… · not set up yet`}
          actions={
            a.status === "ACTIVE" ? (
              <ButtonLink size="lg" variant="primary" href={`/admin/agents/readiness/${encodeURIComponent(a.agent_principal_id)}/setup`}>
                Set up {a.agent_name}
              </ButtonLink>
            ) : (
              <ButtonLink size="lg" href="/admin/agents">
                Switch it on first
              </ButtonLink>
            )
          }
        >
          <p className="text-sm text-ink-muted">
            {a.status === "ACTIVE" ? "Next: choose what it checks, do the practice run, and have another person approve it." : "This agent is not active yet. Finish switching it on, then set it up here."}
          </p>
        </Card>
      ))}
      {!setups.length && !waiting.length ? (
        <EmptyState icon={Bot} title="No access readiness agent set up yet">
          Use the step-by-step setup: it shows where you are, whose turn it is, and the next button. Nothing runs until a second person approves it.
        </EmptyState>
      ) : null}
    </div>
  );
}

function ProposalRow({ p }: { p: ReadinessProposal }) {
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm">
      <Link className="inline-flex min-h-11 items-center font-medium text-brand-700 underline" href={`/admin/agent-review/${encodeURIComponent(p.proposal_id)}`}>
        {p.rule_id} {RULE_TEXT[p.rule_id] ?? p.finding_code}
      </Link>
      <code className="font-mono text-xs">{p.target}</code>
      <Badge tone={severityTone(p.severity)}>Severity: {p.severity}</Badge>
      <Badge>{p.status.replace("_", " ").toLowerCase()}</Badge>
    </li>
  );
}

/** Where the Access Readiness agent starts: its setups with their runs, and the review proposals waiting for a person. */
export function ReadinessHomePage() {
  const setups = useCellQuery(READINESS_KEY, (api) => api.accessReadiness.setups());
  const proposals = useCellQuery([...READINESS_KEY, "proposals"], (api) => api.accessReadiness.proposals());
  return (
    <>
      <PageHeader
        title="Access readiness agent"
        description="Checks mandate metadata against fixed rules and proposes reviews for a person. It cannot change anyone's access."
        breadcrumbs={[{ label: "Agents & tools", href: "/admin/agents" }, { label: "Access readiness" }]}
        actions={
          <ButtonLink size="lg" variant="primary" icon={<Plus aria-hidden className="size-4" />} href="/admin/agents/readiness/start">
            Set up step by step
          </ButtonLink>
        }
      />
      <div className="space-y-5">
        <Banner tone="info" title="How to use each agent">
          1. Set up: choose what the agent checks. 2. Approve: another person approves that setup. 3. Run: press Run now, then read the suggestions below. Each agent counts its own runs.
          To add one more, press Add another agent and follow the steps.
        </Banner>
        <ReadinessQuery query={setups}>{(data) => <Agents setups={data.items} />}</ReadinessQuery>
        <LimitsCard />
        <Card title="Review proposals" description="Suggestions an agent made for a person to review.">
          <Banner tone="info" title="No access permissions will change">
            {NO_CHANGE_NOTICE}
          </Banner>
          <div className="mt-3">
            <ReadinessQuery query={proposals} loadingRows={2}>
              {(data) =>
                data.items.length ? (
                  <ul className="divide-y divide-border">{data.items.map((p) => <ProposalRow key={p.proposal_id} p={p} />)}</ul>
                ) : (
                  <p className="text-sm text-ink-muted">No proposals yet.</p>
                )
              }
            </ReadinessQuery>
          </div>
        </Card>
      </div>
    </>
  );
}
