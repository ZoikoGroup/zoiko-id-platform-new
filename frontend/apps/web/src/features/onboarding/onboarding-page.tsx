"use client";

import type { DeploymentMode, GateReport, OnboardingPlan, TenantView } from "@zoiko/api-client";
import { Banner, Button, ButtonLink, Card, Checkbox, KeyValues, RadioCards, Select, StatusBadge, TextField, cn, type EnvironmentKind } from "@zoiko/ui";
import {
  Building2,
  Check,
  ChevronRight,
  CircleCheck,
  Clock,
  Eye,
  FileText,
  Globe,
  KeyRound,
  Layers,
  Lock,
  Rocket,
  ShieldAlert,
  Target,
  Users,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { EnvPill } from "@/components/env-pill";
import { PageHero } from "@/components/page-hero";
import { ApprovalsWaiting } from "@/features/approvals/guided-approval";
import { APPS_KEY } from "@/features/onboarding/applications-page";
import { ConnectGuide, PilotReadiness, ShadowProgress } from "@/features/onboarding/connect-guide";
import { ApiErrorView, QueryView, useCellMutation, useCellQuery } from "@/lib/cell";
import { RegionText } from "@/features/admin/residency/region-text";

import { type ChipTone, type StepChip, type StepState, connectorCounts, plural, statusChip, summarize } from "./onboarding-view";
import { useCompanyCheck } from "./use-company-check";

import {
  ApprovalStep,
  DOMAINS_KEY,
  GATES_KEY,
  GateList,
  LIFECYCLE,
  PLANS_KEY,
  TENANT_KEY,
  blockingCount,
  gateHref,
  gateLabel,
  lifecycleIndex,
  standing,
  useTenant,
} from "./shared";
import { UserText } from "@/lib/user-text";

const MANAGE = "tenant.onboarding.manage";
const ACTIVATE = "tenant.onboarding.activate";

const MODES: { id: DeploymentMode; label: string; description: string }[] = [
  { id: "O0", label: "Native Zoiko iD", description: "Zoiko iD signs people in and decides access." },
  { id: "O1", label: "Authorization overlay", description: "Your identity provider signs people in; Zoiko iD decides protected actions." },
  { id: "O2", label: "Assurance overlay", description: "As O1, plus step-up, verification, authority and mandates." },
  { id: "O3", label: "Federated trust overlay", description: "Several organizations and identity providers share one authority plane." },
];

function CreatePlan() {
  const [mode, setMode] = useState<DeploymentMode>("O0");
  const create = useCellMutation((api) => api.onboarding.createPlan({ target_mode: mode }), { invalidate: [PLANS_KEY], success: "Onboarding plan created" });
  return (
    <div className="space-y-4">
      <RadioCards label="How will your company use Zoiko iD?" value={mode} onChange={(v) => setMode(v as DeploymentMode)} columns={2} options={MODES} />
      <p className="text-xs text-ink-muted">
        The plan records the target mode and the shadow exit criteria (platform defaults: 100 shadow decisions, full high-risk context, no critical
        false allows, p95 within 60 ms). Criteria can only be made stricter.
      </p>
      <Button pending={create.isPending} onPress={() => create.mutate(undefined)}>
        Create plan
      </Button>
      {create.error ? <ApiErrorView error={create.error} title="The plan was not created" /> : null}
    </div>
  );
}

function PlanSummary({ plan }: { plan: OnboardingPlan }) {
  return (
    <KeyValues
      columns={3}
      items={[
        ["Plan", `v${plan.version}`],
        ["Status", <StatusBadge key="s" state={plan.status} kind="Plan" size="xs" />],
        ["Target mode", MODES.find((m) => m.id === plan.target_mode)?.label ?? plan.target_mode],
      ]}
    />
  );
}

const ROLLBACK_REASONS = [
  { id: "CRITICAL_FALSE_ALLOW", label: "Critical false allow" },
  { id: "ERROR_RATE", label: "Error or latency regression" },
  { id: "INCIDENT", label: "Open incident" },
  { id: "OWNER_DECISION", label: "Owner decision" },
];

/** Back to the previous safe stage (OVERLAY-001 §20): pilot scopes stop enforcing at once; nothing
 * about identities or authority is undone. Available from shadow and pilot. */
function Rollback({ plan }: { plan: OnboardingPlan }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("OWNER_DECISION");
  const roll = useCellMutation((api) => api.onboarding.rollback(plan.plan_id, reason), {
    invalidate: [TENANT_KEY, GATES_KEY, PLANS_KEY, ["onboarding", "stages", plan.plan_id]],
    success: (r) => `Rolled back to ${r.tenant_status.toLowerCase()}`,
    onSuccess: () => setOpen(false),
  });
  return (
    <Card title="Roll back" description="Return to the previous safe stage. Enforcement in pilot scopes stops immediately; nothing else is undone.">
      {open ? (
        <div className="flex flex-wrap items-end gap-3">
          <Select label="Why" value={reason} onChange={setReason} options={ROLLBACK_REASONS} className="min-w-56" />
          <Button variant="danger" pending={roll.isPending} onPress={() => roll.mutate(undefined)}>
            Roll back now
          </Button>
          <Button variant="ghost" onPress={() => setOpen(false)}>
            Cancel
          </Button>
        </div>
      ) : (
        <Button variant="danger-outline" onPress={() => setOpen(true)}>
          Roll back…
        </Button>
      )}
      {roll.error ? <div className="mt-3"><ApiErrorView error={roll.error} title="Not rolled back" /></div> : null}
    </Card>
  );
}

const RISKS = [
  { id: "0", label: "R0 — read only" },
  { id: "1", label: "R1 — low risk" },
  { id: "2", label: "R2 — sensitive" },
  { id: "3", label: "R3 — critical" },
];

/** Pilot stages (OVERLAY-001 §19): only what an ACTIVE stage covers is enforced; everything else
 * stays evaluate-only. Each stage is activated by a second administrator. */
function PilotStages({ plan }: { plan: OnboardingPlan }) {
  const key = ["onboarding", "stages", plan.plan_id];
  const stages = useCellQuery(key, (api) => api.onboarding.stages(plan.plan_id));
  const apps = useCellQuery(APPS_KEY, (api) => api.integration.applications());
  const [name, setName] = useState("");
  const [risk, setRisk] = useState("1");
  const [chosen, setChosen] = useState<string[]>([]);
  const [activating, setActivating] = useState<string | null>(null);
  const add = useCellMutation(
    (api) => api.onboarding.addStage(plan.plan_id, name.trim(), { applications: chosen, max_risk: Number(risk) }),
    {
      invalidate: [key],
      success: "Stage planned",
      onSuccess: () => {
        setName("");
        setChosen([]);
      },
    },
  );
  const activate = useCellMutation((api, v: { stage: string; approval: string }) => api.onboarding.activateStage(v.stage, v.approval), {
    invalidate: [key],
    success: "Stage enforced",
    onSuccess: () => setActivating(null),
  });
  const active = (apps.data?.items ?? []).filter((a) => a.status === "ACTIVE");
  return (
    <div className="space-y-4">
      <QueryView query={stages}>
        {(r) =>
          r.items.length ? (
            <ul className="divide-y divide-border rounded-card border border-border">
              {r.items.map((st) => (
                <li key={st.stage_id} className="space-y-3 px-4 py-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-medium text-ink">{st.name}</span>
                      <StatusBadge state={st.status} kind="Stage" size="xs" />
                    </div>
                    <span className="text-xs text-ink-muted">
                      up to R{st.scope.max_risk} ·{" "}
                      {st.scope.applications.length ? `${st.scope.applications.length} application(s)` : "every application"}
                    </span>
                    {st.status === "PLANNED" ? (
                      <Button size="sm" variant="secondary" onPress={() => setActivating(activating === st.stage_id ? null : st.stage_id)}>
                        Enforce…
                      </Button>
                    ) : null}
                  </div>
                  {activating === st.stage_id ? (
                    <ApprovalStep
                      action={ACTIVATE}
                      resource={`onboarding_stage:${st.stage_id}`}
                      change="ACTIVATE"
                      label="Enforce stage"
                      onRun={(id) => activate.mutate({ stage: st.stage_id, approval: id })}
                      pending={activate.isPending}
                      error={activate.error}
                    />
                  ) : null}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-ink-muted">No stages yet. Start small: one application, low-risk actions.</p>
          )
        }
      </QueryView>
      <div className="space-y-3 rounded-card border border-border p-4">
        <div className="text-sm font-semibold text-ink">Plan a stage</div>
        <div className="grid gap-3 sm:grid-cols-2">
          <TextField label="Name" value={name} onChange={setName} placeholder="Finance team, low risk" />
          <Select label="Highest risk enforced" value={risk} onChange={setRisk} options={RISKS} />
        </div>
        {active.length ? (
          <fieldset className="space-y-2">
            <legend className="text-xs font-medium text-ink-muted">Applications (none selected = all)</legend>
            <div className="grid gap-2 sm:grid-cols-2">
              {active.map((a) => (
                <Checkbox
                  key={a.application_id}
                  isSelected={chosen.includes(a.application_id)}
                  onChange={() => setChosen((l) => (l.includes(a.application_id) ? l.filter((x) => x !== a.application_id) : [...l, a.application_id]))}
                >
                  {a.name}
                </Checkbox>
              ))}
            </div>
          </fieldset>
        ) : null}
        <Button size="sm" pending={add.isPending} isDisabled={!name.trim()} onPress={() => add.mutate(undefined)}>
          Add stage
        </Button>
        {add.error ? <ApiErrorView error={add.error} title="The stage was not added" /> : null}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------------------ the page's step model */

/** One setup item as the page draws it: the same facts feed the progress cards, the journey and the list, so their counts always agree. */
type StepView = {
  n: number;
  id: string;
  title: string;
  /** The short name under the circle in the journey. */
  short: string;
  description: ReactNode;
  state: StepState;
  /** A blocking gate or an unfinished check says the person has something to do here. */
  needsAction: boolean;
  /** Replaces the status chip when the step has a more exact word (a draft plan, for one). */
  chip?: StepChip;
  /** The small grey chip beside the status: "2 verified domains". */
  info?: string;
  icon: LucideIcon;
  /** What opens when the row is expanded: the step's real actions. */
  content?: ReactNode;
};

const CHIP_TONE: Record<ChipTone, string> = {
  ok: "bg-ok-bg text-ok-fg",
  info: "bg-brand-50 text-brand-700",
  warn: "bg-warn-bg text-warn-fg",
  danger: "bg-danger-bg text-danger-fg",
  neutral: "bg-sunken text-ink-muted",
};

function Chip({ chip }: { chip: StepChip }) {
  return (
    <span className={cn("inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold", CHIP_TONE[chip.tone])}>
      {chip.tone === "ok" ? <Check aria-hidden className="size-3" strokeWidth={3} /> : null}
      {chip.label}
    </span>
  );
}

/** A setup item: icon, title, what it is, where it stands, and (expanded) the step's own actions. */
function SetupRow({ s }: { s: StepView }) {
  const [open, setOpen] = useState(s.state === "current");
  const Icon = s.icon;
  const chip = s.chip && s.state !== "done" ? s.chip : statusChip(s.state, s.needsAction);
  const expandable = Boolean(s.content);
  return (
    <li className={cn("border-b border-border last:border-b-0", s.needsAction && s.state !== "done" && "bg-danger-bg/30")}>
      <button
        type="button"
        aria-expanded={expandable ? open : undefined}
        disabled={!expandable}
        onClick={() => setOpen((o) => !o)}
        className="flex w-full flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 text-start outline-none enabled:hover:bg-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-500 sm:gap-x-4 sm:px-5"
      >
        <span className={cn("flex size-9 shrink-0 items-center justify-center rounded-lg", s.state === "done" ? "bg-ok-bg text-ok-fg" : s.needsAction ? "bg-danger-bg text-danger-fg" : "bg-brand-50 text-brand-600")}>
          <Icon aria-hidden className="size-4.5" />
        </span>
        <span className="min-w-0 flex-1 basis-40">
          <span className="block font-display text-sm font-semibold text-ink sm:text-base">
            {s.n}. {s.title}
          </span>
          <span className="mt-0.5 block text-xs text-ink-muted sm:text-sm">{s.description}</span>
        </span>
        <span className="order-last flex basis-full flex-wrap items-center gap-2 ps-12 sm:order-none sm:basis-auto sm:justify-end sm:ps-0">
          <Chip chip={chip} />
          {s.info ? <span className="whitespace-nowrap rounded-md border border-border bg-surface px-2.5 py-0.5 text-xs font-medium text-ink">{s.info}</span> : null}
        </span>
        {expandable ? <ChevronRight aria-hidden className={cn("size-4 shrink-0 text-ink-subtle transition-transform", open && "rotate-90")} /> : <span aria-hidden className="size-4 shrink-0" />}
      </button>
      {open && s.content ? <div className="border-t border-border bg-canvas/60 px-4 py-4 sm:px-5 sm:ps-[4.25rem]">{s.content}</div> : null}
    </li>
  );
}

/** The four numbers across the top. A value that is still loading shows a dash, never a number that may be wrong. */
function SummaryCards({ cards }: { cards: { label: string; value: ReactNode; note?: string; icon: LucideIcon; tone: "brand" | "danger" | "ok" | "warn"; tint?: boolean }[] }) {
  const TILE = { brand: "bg-brand-50 text-brand-600", danger: "bg-danger-bg text-danger-fg", ok: "bg-ok-bg text-ok-fg", warn: "bg-warn-bg text-warn-fg" };
  return (
    <ul className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4" aria-label="Onboarding summary">
      {cards.map((c) => {
        const Icon = c.icon;
        return (
          <li key={c.label} className={cn("flex flex-col items-start gap-2 rounded-xl border border-border p-3 shadow-card sm:flex-row sm:items-center sm:gap-3 sm:p-4", c.tint ? "bg-brand-50/70" : "bg-surface")}>
            <span className={cn("flex size-9 shrink-0 items-center justify-center rounded-xl sm:size-10", TILE[c.tone])}>
              <Icon aria-hidden className="size-5" />
            </span>
            <span className="min-w-0">
              <span className="block text-xs leading-tight text-ink-muted sm:text-sm">{c.label}</span>
              <span className="tabular block font-display text-xl font-bold leading-tight text-ink sm:text-2xl">{c.value}</span>
              {c.note ? <span className="block text-xs text-ink-muted">{c.note}</span> : null}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

/** The steps as a track: a check for each one done, the one in focus filled, the rest empty. It scrolls sideways on a phone. */
function Journey({ steps, focus, stage }: { steps: StepView[]; focus: number; stage: string }) {
  const trackRef = useRef<HTMLOListElement | null>(null);
  const focusRef = useRef<HTMLLIElement | null>(null);
  useEffect(() => {
    // Centre the current step inside the track only; the page itself never scrolls.
    const ol = trackRef.current;
    const li = focusRef.current;
    if (!ol || !li || ol.scrollWidth <= ol.clientWidth) return;
    const left = li.getBoundingClientRect().left - ol.getBoundingClientRect().left + ol.scrollLeft;
    ol.scrollTo({ left: left - ol.clientWidth / 2 + li.clientWidth / 2 });
  }, [focus, steps.length]);
  return (
    <section aria-label="Onboarding journey" className="rounded-xl border border-border bg-surface p-4 shadow-card sm:p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 className="font-display text-base font-semibold text-ink sm:text-lg">Onboarding journey ({steps.length} steps)</h2>
        <p className="text-xs text-ink-muted sm:text-sm">
          Step {focus + 1} of {steps.length} • {stage}
        </p>
      </div>
      <ol ref={trackRef} className="relative mt-4 flex overflow-x-auto pb-2" aria-label="Steps overview">
        {steps.map((s, i) => {
          const done = s.state === "done";
          const prevDone = i > 0 && steps[i - 1]?.state === "done";
          const here = i === focus;
          return (
            <li key={s.id} ref={here ? focusRef : undefined} aria-current={here ? "step" : undefined} className="flex min-w-[4.5rem] flex-1 flex-col items-center gap-1.5 text-center">
              <span className="flex w-full items-center">
                <span aria-hidden className={cn("h-0.5 flex-1", i === 0 ? "bg-transparent" : prevDone ? "bg-ok-solid" : "bg-border")} />
                <span
                  className={cn(
                    "flex size-8 shrink-0 items-center justify-center rounded-full border-2 text-xs font-semibold",
                    done
                      ? "border-ok-solid bg-ok-solid text-white"
                      : here
                        ? "border-brand-600 bg-brand-600 text-on-brand"
                        : s.state === "optional"
                          ? "border-dashed border-border-strong bg-surface text-ink-muted"
                          : "border-border-strong bg-surface text-ink-muted",
                  )}
                >
                  {done ? <Check aria-hidden className="size-4" strokeWidth={3} /> : s.n}
                </span>
                <span aria-hidden className={cn("h-0.5 flex-1", i === steps.length - 1 ? "bg-transparent" : done ? "bg-ok-solid" : "bg-border")} />
              </span>
              <span className={cn("px-1 text-[0.7rem] leading-tight sm:text-xs", here ? "font-semibold text-ink" : "text-ink-muted")}>{s.short}</span>
              <span className="sr-only">{done ? "done" : here ? "current step" : s.state === "optional" ? "optional" : "not started"}</span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function SideCard({ icon: Icon, title, children }: { icon: LucideIcon; title: string; children: ReactNode }) {
  return (
    <section className="rounded-xl border border-border bg-surface p-4 shadow-card sm:p-5">
      <h2 className="flex items-center gap-2.5 font-display text-base font-semibold text-ink">
        <span className="flex size-8 items-center justify-center rounded-lg bg-brand-50 text-brand-600">
          <Icon aria-hidden className="size-4" />
        </span>
        {title}
      </h2>
      <div className="mt-3">{children}</div>
    </section>
  );
}

function Wizard({ tenant, environment }: { tenant: TenantView; environment: EnvironmentKind }) {
  const gates = useCellQuery(GATES_KEY, (api) => api.onboarding.gates(), { refetchInterval: 15_000 });
  const plans = useCellQuery(PLANS_KEY, (api) => api.onboarding.plans());
  const domains = useCellQuery(DOMAINS_KEY, (api) => api.tenant.domains());
  const apps = useCellQuery(APPS_KEY, (api) => api.integration.applications());
  const connectors = useCellQuery(["integration", "connectors"], (api) => api.integration.connectors());
  // Step 1 is done when the company check of the latest claim is complete, as the server reports it. Not the stage, and not the KYB grade.
  const company = useCompanyCheck();
  const [report, setReport] = useState<GateReport | null>(null);

  const plan = plans.data?.items.find((p) => p.status !== "SUPERSEDED") ?? null;
  const at = lifecycleIndex(tenant.status);
  const past = (s: string) => at > lifecycleIndex(s);
  const verifiedDomains = domains.data?.items.filter((d) => d.status === "VERIFIED").length ?? 0;
  const activeApps = apps.data?.items.filter((a) => a.status === "ACTIVE" && a.pep_client_id).length ?? 0;
  const { idps, sources } = connectorCounts(connectors.data?.items);

  const refresh = [TENANT_KEY, GATES_KEY, PLANS_KEY];
  const onMoved = (r: GateReport) => setReport(r);
  const approve = useCellMutation((api, id: string) => api.onboarding.approvePlan(plan?.plan_id ?? "", id), { invalidate: refresh, success: "Plan approved" });
  const validate = useCellMutation((api) => api.onboarding.validatePlan(plan?.plan_id ?? ""), { onSuccess: onMoved });
  const integrate = useCellMutation((api) => api.onboarding.startIntegration(plan?.plan_id ?? ""), {
    invalidate: refresh,
    success: "Integration started",
    onSuccess: onMoved,
  });
  const shadow = useCellMutation((api) => api.onboarding.startShadow(plan?.plan_id ?? ""), { invalidate: refresh, success: "Shadow started", onSuccess: onMoved });
  const pilot = useCellMutation((api, id: string) => api.onboarding.startPilot(plan?.plan_id ?? "", id), {
    invalidate: refresh,
    success: "Pilot started",
    onSuccess: onMoved,
  });
  const launch = useCellMutation((api, id: string) => api.onboarding.activate(plan?.plan_id ?? "", id), {
    invalidate: refresh,
    success: "Your company is live",
    onSuccess: onMoved,
  });

  const shown = report?.gates.length ? report.gates : (gates.data?.gates ?? []);
  const blocking = blockingCount(shown);
  const failing = shown.filter((g) => g.blocking && g.status !== "PASS");
  const blockedBy = (ids: string[]) => failing.some((g) => ids.includes(g.gate_id));
  const resource = `onboarding_plan:${plan?.plan_id ?? ""}`;

  const state = (done: boolean, current: boolean, optional = false): StepState => (done ? "done" : current ? "current" : optional ? "optional" : "todo");
  const companyState: StepState = company.check.verified ? state(true, false) : company.pending ? state(past("ORGANIZATION_VERIFYING"), false) : state(false, true);

  const steps: StepView[] = [
    {
      n: 1,
      id: "organization",
      title: "Organization",
      short: "Organization",
      icon: Building2,
      state: companyState,
      needsAction: (!company.check.verified && !company.pending) || blockedBy(["organization.root", "tenant.owner"]),
      description: company.check.verified ? "Company verified; you are its owner." : company.pending ? "Checking the company check…" : company.check.detail,
      content: (
        <ButtonLink href="/admin/company-verification" variant={company.check.verified ? "secondary" : "primary"} size="sm">
          {company.check.verified ? "Company verification" : "Verify your company"}
        </ButtonLink>
      ),
    },
    {
      n: 2,
      id: "domains",
      title: "Domains & residency",
      short: "Domains",
      icon: Globe,
      state: state(verifiedDomains > 0 && past("CONFIGURING"), tenant.status === "CONFIGURING"),
      needsAction: blockedBy(["tenant.domain", "residency.placement"]),
      description: `${plural(verifiedDomains, "verified domain")}. Residency sets where your data lives.`,
      info: plural(verifiedDomains, "verified domain"),
      content: (
        <div className="flex flex-wrap gap-2">
          <ButtonLink href="/admin/domains" variant="secondary" size="sm">
            Domains
          </ButtonLink>
          <ButtonLink href="/admin/residency" variant="secondary" size="sm">
            Residency
          </ButtonLink>
        </div>
      ),
    },
    {
      n: 3,
      id: "identity",
      title: "Identity",
      short: "Identity",
      icon: KeyRound,
      state: state(idps > 0, false, true),
      needsAction: false,
      description: "Connect your identity provider (OIDC or SAML) if people already sign in elsewhere.",
      info: idps > 0 ? plural(idps, "identity provider") : undefined,
      content: (
        <ButtonLink href="/admin/identity-providers" variant="secondary" size="sm">
          Identity providers
        </ButtonLink>
      ),
    },
    {
      n: 4,
      id: "provisioning",
      title: "Provisioning",
      short: "Provisioning",
      icon: Users,
      state: state(sources > 0, false, true),
      needsAction: false,
      description: "Keep people in sync from your directory or HR system with SCIM.",
      info: sources > 0 ? plural(sources, "source") : undefined,
      content: (
        <ButtonLink href="/admin/provisioning" variant="secondary" size="sm">
          Provisioning
        </ButtonLink>
      ),
    },
    {
      n: 5,
      id: "applications",
      title: "Applications",
      short: "Applications",
      icon: Layers,
      state: state(activeApps > 0, tenant.status === "INTEGRATING" && activeApps === 0),
      needsAction: false,
      description: `${plural(activeApps, "active application")} connected to Zoiko iD.`,
      info: plural(activeApps, "application"),
      content: <ConnectGuide apps={apps.data?.items ?? []} />,
    },
    {
      n: 6,
      id: "plan",
      title: "Policy & plan",
      short: "Policy & plan",
      icon: FileText,
      state: state(plan?.status === "APPROVED", tenant.status === "CONFIGURING" && plan?.status !== "APPROVED"),
      needsAction: false,
      description: plan ? `Plan v${plan.version}: ${plan.status.toLowerCase()}.` : "Choose how you will use Zoiko iD and approve the onboarding plan.",
      chip: plan?.status === "DRAFT" ? { label: `Draft (v${plan.version})`, tone: "info" } : undefined,
      content: !plan ? (
        <CreatePlan />
      ) : (
        <div className="space-y-4">
          <PlanSummary plan={plan} />
          {plan.status === "DRAFT" ? (
            <ApprovalStep
              action={MANAGE}
              resource={resource}
              change="APPROVE"
              label="Approve plan"
              onRun={(id) => approve.mutate(id)}
              pending={approve.isPending}
              error={approve.error}
            />
          ) : null}
          {plan.status === "APPROVED" && tenant.status === "CONFIGURING" ? (
            <Button pending={integrate.isPending} onPress={() => integrate.mutate(undefined)}>
              Start integrating
            </Button>
          ) : null}
          {integrate.error ? <ApiErrorView error={integrate.error} title="Integration did not start" /> : null}
        </div>
      ),
    },
    {
      n: 7,
      id: "shadow",
      title: "Shadow",
      short: "Shadow",
      icon: Eye,
      state: state(past("SHADOW"), tenant.status === "INTEGRATING" || tenant.status === "SHADOW"),
      needsAction: false,
      description: "Zoiko iD evaluates decisions next to your current system without enforcing them.",
      content: (
        <div className="space-y-3">
          {tenant.status === "INTEGRATING" ? (
            <Button pending={shadow.isPending} isDisabled={!plan || activeApps === 0} onPress={() => shadow.mutate(undefined)}>
              Start shadow
            </Button>
          ) : null}
          {tenant.status === "SHADOW" || tenant.status === "PILOT" ? <ShadowProgress /> : null}
          {shadow.error ? <ApiErrorView error={shadow.error} title="Shadow did not start" /> : null}
        </div>
      ),
    },
    {
      n: 8,
      id: "pilot",
      title: "Pilot",
      short: "Pilot",
      icon: Target,
      state: state(past("PILOT"), tenant.status === "SHADOW" || tenant.status === "PILOT"),
      needsAction: false,
      description: "Enforce for an approved, scoped pilot only.",
      content:
        tenant.status === "SHADOW" && plan ? (
          <div className="space-y-3">
            <PilotReadiness />
            <ApprovalStep
              action={ACTIVATE}
              resource={resource}
              change="START_PILOT"
              label="Start pilot"
              onRun={(id) => pilot.mutate(id)}
              pending={pilot.isPending}
              error={pilot.error}
            />
          </div>
        ) : tenant.status === "PILOT" && plan ? (
          <PilotStages plan={plan} />
        ) : (
          <p className="text-sm text-ink-muted">Available once shadow evaluation is running.</p>
        ),
    },
    {
      n: 9,
      id: "launch",
      title: "Launch",
      short: "Launch",
      icon: Rocket,
      state: state(tenant.status === "ACTIVE", tenant.status === "PILOT"),
      needsAction: false,
      description: "Production enforcement under the approved configuration.",
      content:
        tenant.status === "ACTIVE" ? (
          <Banner tone="ok" icon={Rocket} title="Live">
            Your company is live on Zoiko iD.
          </Banner>
        ) : tenant.status === "PILOT" && plan ? (
          blocking ? (
            <Banner tone="warn" icon={Lock} title="Launch is locked">
              {blocking} blocking gate{blocking === 1 ? "" : "s"} must pass first. There is no launch-anyway bypass.
            </Banner>
          ) : (
            <ApprovalStep
              action={ACTIVATE}
              resource={resource}
              change="ACTIVATE"
              label="Launch"
              onRun={(id) => launch.mutate(id)}
              pending={launch.isPending}
              error={launch.error}
            />
          )
        ) : (
          <p className="text-sm text-ink-muted">Available during the pilot, once every mandatory gate passes.</p>
        ),
    },
  ];

  const prog = summarize(steps.map((s) => s.state));

  /** Shown above the journey on a phone or tablet (it is the thing to fix), and in the side column on a desktop. */
  const blockingCallout = failing.length ? (
            <section role="alert" className="rounded-xl border border-danger-solid/30 bg-danger-bg/50 p-4 sm:p-5">
              <h2 className="flex items-center gap-2 font-display text-base font-semibold text-danger-fg">
                <ShieldAlert aria-hidden className="size-5" /> {plural(failing.length, "blocking gate")}
              </h2>
              <ul className="mt-2 space-y-3">
                {failing.slice(0, 3).map((g) => {
                  const href = gateHref(g.gate_id);
                  return (
                    <li key={`${g.stage}:${g.gate_id}`}>
                      <p className="text-sm text-ink">{gateLabel(g.gate_id)}</p>
                      {g.detail ? <p className="text-xs text-ink-muted">{g.detail}</p> : null}
                      {href ? (
                        <ButtonLink href={href} variant="secondary" size="sm" className="mt-2 min-h-10 bg-surface">
                          Go to {href.split("/").pop()}
                        </ButtonLink>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
              {failing.length > 3 ? <p className="mt-2 text-xs text-ink-muted">{failing.length - 3} more in the gates list below.</p> : null}
            </section>
  ) : null;
  const loading = gates.isPending || plans.isPending || domains.isPending || apps.isPending || connectors.isPending || company.pending;
  const dash = <span aria-label="Loading">—</span>;
  const stageLabel = at >= 0 ? (LIFECYCLE[at]?.label ?? tenant.status) : tenant.status.replace(/_/g, " ").toLowerCase().replace(/^./, (c) => c.toUpperCase());
  const modeLabel = MODES.find((m) => m.id === tenant.deployment_mode)?.label ?? tenant.deployment_mode;

  return (
    <div className="space-y-4">
      <SummaryCards
        cards={[
          { label: "Overall progress", value: loading ? dash : `${prog.percent}%`, note: loading ? undefined : `${prog.done} of ${prog.total} steps`, icon: Layers, tone: "brand", tint: true },
          { label: "Blocking gates", value: loading ? dash : failing.length, icon: ShieldAlert, tone: failing.length ? "danger" : "ok" },
          { label: "Completed", value: loading ? dash : prog.done, icon: CircleCheck, tone: "brand" },
          { label: "In progress", value: loading ? dash : prog.inProgress, icon: Clock, tone: "warn" },
        ]}
      />

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_21rem]">
        <div className="min-w-0 space-y-4">
          {blockingCallout ? <div className="xl:hidden">{blockingCallout}</div> : null}
          <Journey steps={steps} focus={prog.focus} stage={stageLabel} />
          <section aria-label="Setup items" className="overflow-hidden rounded-xl border border-border bg-surface shadow-card">
            <h2 className="border-b border-border px-4 py-3 font-display text-base font-semibold text-ink sm:px-5 sm:text-lg">Setup items</h2>
            <ol aria-label="Onboarding steps">
              {steps.map((s) => (
                <SetupRow key={s.id} s={s} />
              ))}
            </ol>
          </section>
        </div>

        <aside className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-1 xl:content-start">
          <SideCard icon={Rocket} title="Onboarding status">
            <span className={cn("inline-flex rounded-lg px-3 py-1.5 text-sm font-semibold", at < 0 ? "bg-warn-bg text-warn-fg" : tenant.status === "ACTIVE" ? "bg-ok-bg text-ok-fg" : "bg-brand-50 text-brand-700")}>{stageLabel}</span>
            <p className="mt-2 text-sm text-ink-muted">
              {at < 0
                ? `The workspace is ${stageLabel.toLowerCase()}. It is off the normal onboarding path; an owner can see why under Team & invitations and the audit log.`
                : tenant.status === "ACTIVE"
                  ? `Your company is live. ${LIFECYCLE[at]?.meaning ?? ""}`
                  : `Your company is in the ${stageLabel} stage. ${LIFECYCLE[at]?.meaning ?? ""}`}
            </p>
          </SideCard>

          <SideCard icon={Globe} title="Environment & Region">
            <dl className="divide-y divide-border text-sm">
              <div className="flex items-center justify-between gap-3 py-2">
                <dt className="text-ink">Environment</dt>
                <dd>
                  <EnvPill environment={environment} />
                </dd>
              </div>
              <div className="flex items-center justify-between gap-3 py-2">
                <dt className="text-ink">Region</dt>
                <dd className="text-end text-ink-muted">
                  <RegionText cellId={tenant.home_cell_id} />
                </dd>
              </div>
              <div className="flex items-center justify-between gap-3 py-2">
                <dt className="text-ink">Mode</dt>
                <dd className="text-end text-ink-muted">{modeLabel}</dd>
              </div>
            </dl>
          </SideCard>

          {blockingCallout ? <div className="hidden xl:block">{blockingCallout}</div> : null}

          {plan && (tenant.status === "SHADOW" || tenant.status === "PILOT") ? (
            <div className="md:col-span-2 xl:col-span-1">
              <Rollback plan={plan} />
            </div>
          ) : null}
          <div className="md:col-span-2 xl:col-span-1">
          <Card
            title="Gates"
            description={blocking ? `${blocking} blocking` : "Nothing blocking at this stage."}
            actions={
              plan ? (
                <Button size="sm" variant="secondary" pending={validate.isPending} onPress={() => validate.mutate(undefined)}>
                  Validate
                </Button>
              ) : null
            }
          >
            <QueryView query={gates}>{() => <GateList gates={shown} empty="No gates apply at this stage." />}</QueryView>
            {validate.error ? <ApiErrorView error={validate.error} /> : null}
          </Card>
          </div>
        </aside>
      </div>
    </div>
  );
}

/** Tenant onboarding console (OVERLAY-001 §25): every step backed by a machine-readable gate. */
export function OnboardingPage({ environment }: { environment: EnvironmentKind }) {
  const tenant = useTenant();
  return (
    <div className="space-y-4">
      <PageHero
        icon={Rocket}
        title="Onboarding"
        description="Set your company up step by step. Each step is checked by the platform; launch stays locked until every mandatory gate passes."
      />
      <QueryView query={tenant}>
        {(t) => {
          if (!t) return <Banner tone="warn" title="No company workspace">You are not part of a company workspace.</Banner>;
          const me = standing(t);
          if (me.pendingOwner || t.status === "DRAFT" || t.status === "ORGANIZATION_VERIFYING") {
            return (
              <Banner tone="info" title="Verify your company first" action={<ButtonLink href="/admin/company-verification" size="sm">Verify company</ButtonLink>}>
                Onboarding starts once <UserText>{t.display_name}</UserText> is verified against its official register and you are confirmed as its owner.
              </Banner>
            );
          }
          if (!me.isAdmin) {
            return <Banner tone="info" title="Administrators only">Onboarding is run by the company&apos;s owners and administrators.</Banner>;
          }
          return (
            <div className="space-y-4">
              <ApprovalsWaiting compact />
              <Wizard tenant={t} environment={environment} />
            </div>
          );
        }}
      </QueryView>
    </div>
  );
}
