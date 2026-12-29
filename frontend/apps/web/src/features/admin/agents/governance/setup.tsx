"use client";

import type { GovEffectiveAccess } from "@zoiko/api-client";
import { Badge, Banner, Button, ButtonLink, Card, Checkbox, TextField } from "@zoiko/ui";
import { useState } from "react";

import { ApiErrorView, QueryView, useCellMutation, useCellQuery } from "@/lib/cell";

import { baselineBody } from "./baseline-dialog";
import { GOV_KEY, govKey } from "./logic";
import { AgentGovernanceHeader } from "./shell";
import { KNOWN_REQUESTS, buildLeases, liveTools, rulesAllow, setupProblem, splitTools } from "./setup-logic";

function Step({ n, title, done, children }: { n: number; title: string; done: boolean; children: React.ReactNode }) {
  return (
    <li>
      <Card
        title={
          <span className="flex flex-wrap items-center gap-2">
            {n}. {title}
            <Badge size="xs" tone={done ? "ok" : "warn"}>{done ? "Done" : "To do"}</Badge>
          </span>
        }
      >
        <div className="space-y-3 text-sm">{children}</div>
      </Card>
    </li>
  );
}

function Steps({ agentId, access, agentTools, active, alone }: { agentId: string; access: GovEffectiveAccess; agentTools: string[]; active: boolean; alone: boolean }) {
  const { known, other } = splitTools(agentTools);
  const live = liveTools(access.policy, access.effective_leases);
  const [picked, setPicked] = useState<string[]>(() => (live.length ? known.filter((t) => live.includes(t)) : known));
  const [region, setRegion] = useState(access.policy?.region ?? access.company_baseline?.allowed_regions[0] ?? "");
  const [days, setDays] = useState("90");
  const [sent, setSent] = useState(false);
  const rules = access.company_baseline;
  const rulesDone = rulesAllow(rules, picked, region.trim()) && picked.length > 0;
  const isLive = picked.length > 0 && picked.every((t) => live.includes(t));
  const problem = setupProblem(picked, region, days);
  // a request someone has sent and nobody has decided yet: sending another would only stack a second one
  const waiting = access.requested.some((p) => p.state === "PENDING_APPROVAL");

  const allow = useCellMutation<void, unknown>(
    (api) => api.agentGovernance.setBaseline(baselineBody(rules, [...(rules?.allowed_tools ?? []), ...picked], [...(rules?.allowed_regions ?? []), region.trim()].join(" "))),
    { invalidate: [GOV_KEY], success: "Company rules saved" },
  );

  // one press: draft, send, sign and switch on. Each step is the same guarded call the long way makes.
  const approve = useCellMutation<void, { live: boolean }>(
    async (api) => {
      const draft = await api.agentGovernance.draftPolicy(agentId, {
        leases: buildLeases(access.policy, picked, region.trim(), Number(days)),
        quotas: access.policy?.quotas,
        region: region.trim(),
        ai_enabled: false,
        risk_tier: access.policy?.risk_tier ?? "LOW",
      });
      const request = await api.agentGovernance.requestChange(agentId, { policy_id: draft.policy_id, reason_code: "GUIDED_SETUP" });
      if (!alone) return { live: false };
      await api.agentGovernance.decide(request.request_id, "approve", { policy_hash: request.policy_hash });
      await api.agentGovernance.apply(request.request_id);
      return { live: true };
    },
    { invalidate: [GOV_KEY], onSuccess: (r) => setSent(!r.live) },
  );

  return (
    <ol className="max-w-3xl space-y-4">
      <Step n={1} title="Choose what the agent may do" done={!problem}>
        {known.length ? (
          <div className="space-y-2">
            {known.map((t) => (
              <Checkbox key={t} isSelected={picked.includes(t)} onChange={(on) => setPicked(on ? [...picked, t] : picked.filter((x) => x !== t))}>
                {KNOWN_REQUESTS[t]!.label}
              </Checkbox>
            ))}
          </div>
        ) : (
          <p>This agent has no tool this page can set up.</p>
        )}
        {other.length ? (
          <p className="text-ink-muted">
            Not managed here: {other.join(", ")}. Set these on the Permissions page.
          </p>
        ) : null}
        <div className="grid gap-3 sm:grid-cols-2">
          <TextField label="Region" isRequired value={region} onChange={setRegion} description="Where the agent runs, for example uk-1." />
          <TextField label="Allowed for (days)" isRequired inputMode="numeric" value={days} onChange={setDays} description="1 to 90. Renew it here when it ends." />
        </div>
        {problem ? <p className="text-ink-muted">{problem}</p> : null}
      </Step>

      <Step n={2} title="Allow it for your company" done={rulesDone}>
        <p>Your company rules are the most any agent may use.</p>
        {rulesDone ? null : (
          <Button isDisabled={!!problem} pending={allow.isPending} onPress={() => allow.mutate()}>
            Allow for the company
          </Button>
        )}
        {allow.error ? <ApiErrorView error={allow.error} /> : null}
      </Step>

      <Step n={3} title={alone ? "Approve and switch on" : "Send for approval"} done={isLive}>
        {!active ? (
          <Banner tone="warn" title="The agent is not switched on yet">
            Finish creating the agent first, then approve its permissions here.
          </Banner>
        ) : null}
        {isLive && !waiting ? (
          <Banner tone="ok" title="Approved and switched on">
            {access.effective_leases[0] ? `The agent may work until ${access.effective_leases[0].valid_until.slice(0, 10)}. ` : ""}
            Send a new request only if you change the settings above or the time is running out.
          </Banner>
        ) : (
          <p>
            {alone
              ? "You approve this yourself and it takes effect at once. The record shows that one person approved it."
              : "Another Owner or Admin approves it under Approvals. Nothing changes until they do."}
          </p>
        )}
        {waiting ? (
          <Banner tone="info" title="Waiting for approval" live="polite">
            A request is with the approvers. This page updates when they decide.{" "}
            <ButtonLink href="/admin/agents/governance/approvals" variant="secondary">Open approvals</ButtonLink>
          </Banner>
        ) : null}
        <Button
          variant={isLive ? "secondary" : "primary"}
          isDisabled={!active || !rulesDone || !!problem || waiting}
          pending={approve.isPending}
          onPress={() => approve.mutate()}
        >
          {alone ? (isLive ? "Approve again" : "Approve and switch on") : isLive ? "Send a change for approval" : "Send for approval"}
        </Button>
        {sent && !waiting && !isLive ? (
          <Banner tone="info" title="Sent for approval" live="polite">
            <ButtonLink href="/admin/agents/governance/approvals" variant="secondary">Open approvals</ButtonLink>
          </Banner>
        ) : null}
        {approve.error ? <ApiErrorView error={approve.error} /> : null}
      </Step>
    </ol>
  );
}

export function GovernanceSetup({ agentId }: { agentId: string }) {
  const access = useCellQuery(govKey("access", agentId), (a) => a.agentGovernance.effectiveAccess(agentId), { refetchInterval: 20000 });
  const agent = useCellQuery(["admin", "agents", agentId], (a) => a.agents.get(agentId));
  const overview = useCellQuery(govKey("overview"), (a) => a.agentGovernance.overview());
  return (
    <>
      <AgentGovernanceHeader agentId={agentId} view="setup" title="Set up" description="Three steps to let this agent work. Anything already done is marked done." />
      <QueryView query={access}>
        {(a) =>
          agent.data && overview.data ? (
            <>
              {a.frozen ? <Banner tone="danger" title="Emergency stop in force" live="assertive">Every call is refused until the stop is lifted.</Banner> : null}
              <Steps agentId={agentId} access={a} agentTools={agent.data.allowed_tools} active={agent.data.status === "ACTIVE"} alone={!!overview.data.can_approve_alone} />
            </>
          ) : agent.error || overview.error ? (
            <ApiErrorView error={(agent.error ?? overview.error)!} />
          ) : (
            <p className="text-sm text-ink-muted">Loading…</p>
          )
        }
      </QueryView>
    </>
  );
}
