"use client";

import { ApiError, type OnboardingItem, type OrgOnboarding, type OrgReadiness } from "@zoiko/api-client";
import { Badge, Button, DateTime, EmptyState, LoadingRows, cn } from "@zoiko/ui";
import {
  AlertTriangle,
  Building2,
  Check,
  ClipboardCheck,
  GitBranch,
  Info,
  MapPin,
  ShieldCheck,
  User,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { useState, type ReactNode } from "react";

import { useTenant } from "@/features/onboarding/shared";
import { ApiErrorView, QueryView, useCellMutation, useCellQuery } from "@/lib/cell";

import {
  GOVERNANCE_HREF,
  READINESS_WORDS,
  SOLO_MESSAGE,
  ackKey,
  blockerLines,
  inboxHref,
  remediationHref,
  remediationKeyFor,
} from "./logic";
import { useOrgId } from "./shared";

const KEY = ["org-onboarding"];

/** WF-13C-01: separate completed verification facts from setup tasks, say why anything is restricted, and activate only when the server says so. */
export function SetupPage({ orgParam }: { orgParam: string }) {
  const { orgId, loading, error } = useOrgId(orgParam);
  const tenant = useTenant();
  const q = useCellQuery([...KEY, orgId], (api) => api.org.onboarding(orgId as string), {
    enabled: Boolean(orgId),
    refetchInterval: 20_000,
  });
  const members = useCellQuery(["tenant", "members"], (api) => api.tenant.members(), {
    enabled: Boolean(tenant.data?.tenant_id),
  });

  if (!orgId) {
    if (loading) return <LoadingRows rows={4} />;
    return error ? <ApiErrorView error={error} /> : <EmptyState title="No organization">Sign in to an organization to see its setup.</EmptyState>;
  }

  return (
    <div className="space-y-5">
      <SetupHeroHeader orgId={orgId} />
      <QueryView query={q}>
        {(d) => (
          <Checklist
            orgId={orgId}
            d={d}
            homeCellId={tenant.data?.home_cell_id}
            members={members.data?.items}
            membersPending={members.isPending}
          />
        )}
      </QueryView>
    </div>
  );
}

function SetupHeroHeader({ orgId }: { orgId: string }) {
  return (
    <header className="relative overflow-hidden rounded-2xl border border-border/80 bg-surface px-5 py-5 shadow-[0_1px_3px_rgba(15,23,42,0.04)] sm:px-8">
      <svg
        aria-hidden="true"
        viewBox="0 0 560 160"
        preserveAspectRatio="none"
        className="pointer-events-none absolute inset-y-0 end-0 h-full w-72 sm:w-[26rem] lg:w-[32rem]"
      >
        <defs>
          <linearGradient id="zid-org-setup-ribbon-a" x1="0%" y1="100%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#38BDF8" stopOpacity="0" />
            <stop offset="55%" stopColor="#38BDF8" stopOpacity="0.16" />
            <stop offset="100%" stopColor="#2563EB" stopOpacity="0.45" />
          </linearGradient>
          <linearGradient id="zid-org-setup-ribbon-b" x1="10%" y1="100%" x2="100%" y2="10%">
            <stop offset="0%" stopColor="#22D3EE" stopOpacity="0" />
            <stop offset="60%" stopColor="#06B6D4" stopOpacity="0.22" />
            <stop offset="100%" stopColor="#3B82F6" stopOpacity="0.55" />
          </linearGradient>
        </defs>
        <path d="M40 160 C 170 155, 340 120, 560 12 L 560 160 Z" fill="url(#zid-org-setup-ribbon-a)" />
        <path
          d="M120 160 C 260 142, 405 104, 560 28 L 560 66 C 415 124, 285 152, 165 160 Z"
          fill="url(#zid-org-setup-ribbon-b)"
        />
        <path d="M90 158 C 235 148, 395 106, 560 18" fill="none" stroke="#60A5FA" strokeOpacity="0.35" strokeWidth="1.5" />
      </svg>
      <div className="relative z-10 flex flex-wrap items-start justify-between gap-4">
        <div className="flex min-w-0 items-start gap-4">
          <span className="mt-0.5 flex size-11 shrink-0 items-center justify-center rounded-2xl border border-[#DBEAFE] bg-white text-[#2563EB] shadow-[0_2px_8px_rgba(37,99,235,0.10)] dark:border-brand-200/40 dark:bg-raised dark:text-brand-500">
            <Building2 aria-hidden className="size-5" />
          </span>
          <div className="min-w-0 max-w-2xl">
            <h1 className="font-display text-[1.25rem] font-bold leading-tight tracking-tight text-ink sm:text-[1.5rem]">
              Organization Setup
            </h1>
            <p className="mt-1 text-sm leading-relaxed text-ink-muted">
              Verification facts come from the trust services and cannot be edited here. Setup steps are yours to complete. Nothing on this page can be bought or skipped.
            </p>
          </div>
        </div>
        <Link
          href={inboxHref(orgId)}
          className="inline-flex min-h-11 items-center rounded-lg border border-border bg-surface/95 px-4 py-2 text-sm font-semibold text-brand-700 shadow-xs transition-colors hover:bg-hover focus-visible:ring-2 focus-visible:ring-brand-500 dark:text-brand-500"
        >
          Approvals
        </Link>
      </div>
    </header>
  );
}

const BANNER_TONE = {
  warn: {
    wrap: "border-[#FDE68A] bg-[#FFFBEB] dark:border-warn-fg/30 dark:bg-warn-bg",
    title: "text-[#B45309] dark:text-warn-fg",
    body: "text-[#78350F] dark:text-ink-muted",
    icon: AlertTriangle,
  },
  ok: {
    wrap: "border-ok-fg/25 bg-ok-bg",
    title: "text-ok-fg",
    body: "text-ink-muted",
    icon: ShieldCheck,
  },
  info: {
    wrap: "border-info-fg/25 bg-info-bg",
    title: "text-info-fg",
    body: "text-ink-muted",
    icon: Info,
  },
  danger: {
    wrap: "border-danger-fg/25 bg-danger-bg",
    title: "text-danger-fg",
    body: "text-ink-muted",
    icon: AlertTriangle,
  },
} as const;

const READINESS_KPI: Record<OrgReadiness, { label: string; tone: "ok" | "warn" | "info" | "danger" | "neutral" }> = {
  ACTIVE: { label: "Done", tone: "ok" },
  READY_FOR_ACTIVATION: { label: "Ready", tone: "info" },
  LIMITED_SETUP: { label: "In progress", tone: "warn" },
  ACTIVE_LIMITED: { label: "Active (limited)", tone: "warn" },
  RESTRICTED: { label: "Restricted", tone: "danger" },
  DRAFT: { label: "Not started", tone: "neutral" },
};

function Checklist({
  orgId,
  d,
  homeCellId,
  members,
  membersPending,
}: {
  orgId: string;
  d: OrgOnboarding;
  homeCellId?: string;
  members?: { role: string; progress: string }[];
  membersPending: boolean;
}) {
  const word = READINESS_WORDS[d.readiness];
  const banner = BANNER_TONE[word.tone];
  const BannerIcon = banner.icon;
  const [blocked, setBlocked] = useState<string[] | null>(null);

  const accept = useCellMutation(
    (api, a: { kind: OrgOnboarding["acknowledgements"][number]["kind"]; version: string }) =>
      api.org.acknowledge(
        orgId,
        { kind: a.kind, version: a.version, locale: typeof navigator === "undefined" ? undefined : navigator.language },
        ackKey(a.kind, a.version),
      ),
    {
      invalidate: [KEY],
      success: "Recorded",
    },
  );
  const activate = useCellMutation((api) => api.org.activate(orgId), {
    invalidate: [KEY],
    success: (r) => (r.activated_now ? "Organization activated" : "Already active"),
    onSuccess: () => setBlocked(null),
  });

  const refusal = activate.error instanceof ApiError && activate.error.code === "ACTIVATION_BLOCKED" ? activate.error : null;
  const reasons = blocked ?? (refusal ? blockerLines(refusal.details, d.blockers) : d.blockers);
  const accepted = Object.fromEntries(d.acknowledgements.map((a) => [a.kind, a]));

  const verifiedTrust = d.trust.filter((i) => i.done).length;
  const allTrustDone = d.trust.length > 0 && verifiedTrust === d.trust.length;
  const doneRequired = d.required.filter((i) => i.done).length;
  const onboardingKpi = READINESS_KPI[d.readiness];

  const joinedOwners = members?.filter((m) => m.role === "OWNER" && m.progress === "ACTIVE").length;
  const joinedMembers = members?.filter((m) => m.progress === "ACTIVE").length;
  const ownerSummary =
    joinedOwners !== undefined
      ? `${joinedOwners} joined ${joinedOwners === 1 ? "owner" : "owners"}`
      : membersPending
        ? "Loading…"
        : d.solo
          ? "1 owner"
          : "Team active";
  const ownerNote =
    joinedMembers !== undefined
      ? `${joinedMembers} active ${joinedMembers === 1 ? "member" : "members"} total`
      : "Active workspace members";

  const checklistRows: { item: OnboardingItem; kindLabel: string }[] = [
    ...d.trust.map((item) => ({ item, kindLabel: "Trust verification" })),
    ...d.required.map((item) => ({ item, kindLabel: "Required setup" })),
    { item: d.approvers, kindLabel: "Recommended for sensitive (A1/A2) approvals" },
  ];

  return (
    <>
      <div
        role="status"
        aria-live="polite"
        className={cn("flex flex-wrap items-center gap-3.5 rounded-2xl border px-5 py-3.5", banner.wrap)}
      >
        <BannerIcon aria-hidden className={cn("size-5 shrink-0", banner.title)} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
            <span className={cn("text-sm font-extrabold uppercase tracking-tight", banner.title)}>{word.title}</span>
            <span className={cn("text-sm", banner.body)}>{word.body}</span>
          </div>
          <p className="mt-1 text-xs text-ink-muted">
            {d.activated_at ? (
              <>
                Activated <DateTime value={d.activated_at} /> ·{" "}
              </>
            ) : null}
            Data region {d.region} · Policy {d.policy_version}
          </p>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard title="Organization onboarding" icon={ClipboardCheck} note={`Policy ${d.policy_version}`}>
          <StatusPill label={onboardingKpi.label} tone={onboardingKpi.tone} />
        </KpiCard>

        <KpiCard title="Company Verification" icon={ShieldCheck} note="From trust services">
          <StatusPill
            label={allTrustDone ? "Completed" : `${verifiedTrust} of ${d.trust.length} verified`}
            tone={allTrustDone ? "ok" : "warn"}
          />
        </KpiCard>

        <KpiCard title="Owner / team" icon={User} note={ownerNote}>
          <div className="text-lg font-extrabold leading-tight text-[#2563EB] dark:text-brand-500 sm:text-xl">
            {ownerSummary}
          </div>
        </KpiCard>

        <KpiCard title="Residency profile" icon={MapPin} note={`Data region: ${d.region}`}>
          <div className="text-lg font-extrabold leading-tight text-[#2563EB] dark:text-brand-500 sm:text-xl">
            Home cell: {homeCellId ?? d.region}
          </div>
        </KpiCard>
      </div>

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)]">
        <section className="min-w-0 overflow-hidden rounded-2xl border border-border/90 bg-surface shadow-[0_2px_8px_rgba(7,20,38,0.05)]">
          <div className="flex items-start gap-3.5 border-b border-border/70 bg-canvas/50 px-5 py-4">
            <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-xl bg-[#EFF6FF] text-[#2563EB] dark:bg-brand-50 dark:text-brand-500">
              <ShieldCheck aria-hidden className="size-5" />
            </span>
            <div className="min-w-0">
              <h2 className="font-serif text-[1.0625rem] font-bold leading-snug text-ink">Organization setup checklist</h2>
              <p className="mt-0.5 text-sm text-ink-muted">Read-only trust assertions and required setup steps</p>
            </div>
          </div>

          <ul className="divide-y divide-border/70 px-5 py-2" aria-label="Organization setup checklist">
            {checklistRows.map(({ item, kindLabel }) => {
              const ack =
                item.key === "controls"
                  ? accepted.ORGANIZATIONAL_CONTROLS
                  : item.key === "region_policy"
                    ? accepted.REGION_POLICY
                    : undefined;
              const href = item.done ? null : remediationHref(item.key);
              const isRestricted = item.status === "Restricted";
              const rowTone: "ok" | "danger" | "warn" = item.done ? "ok" : isRestricted ? "danger" : "warn";

              return (
                <li key={item.key} data-item={item.key} className="flex flex-col gap-3 py-4">
                  <div className="flex items-start gap-4">
                    <span
                      className={cn(
                        "mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full text-white",
                        item.done
                          ? "bg-[#10B981]"
                          : isRestricted
                            ? "bg-danger-solid"
                            : "bg-[#F59E0B]",
                      )}
                    >
                      {item.done ? <Check aria-hidden className="size-3.5" /> : <AlertTriangle aria-hidden className="size-3.5" />}
                    </span>

                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-base font-bold text-ink">{item.title}</span>
                        {!item.required ? (
                          <span className="rounded-full bg-sunken px-2 py-0.5 text-2xs font-semibold text-ink-muted">
                            Recommended
                          </span>
                        ) : null}
                      </div>
                      <p className="mt-0.5 text-sm text-ink-muted">{item.reason ?? kindLabel}</p>
                      {item.next_action ? (
                        <p className="mt-1 text-sm">
                          <span className="text-ink-muted">Next: </span>
                          {href ? (
                            <Link
                              href={href}
                              className="inline-flex min-h-11 items-center font-medium text-brand-700 underline-offset-2 hover:underline dark:text-brand-500"
                            >
                              {item.next_action}
                            </Link>
                          ) : (
                            <span className="text-ink">{item.next_action}</span>
                          )}
                        </p>
                      ) : null}
                      {item.key === "approvers" && d.solo ? (
                        <p className="mt-1.5 text-sm text-ink-muted" data-solo>
                          {SOLO_MESSAGE} You will be told what is needed; no second user is created for you.
                        </p>
                      ) : null}
                    </div>

                    <div className="shrink-0">
                      <StatusPill label={item.status} tone={rowTone} />
                    </div>
                  </div>

                  {ack && !ack.accepted ? (
                    <div className="ms-14 rounded-xl border border-border bg-sunken/70 p-4 text-sm">
                      <p className="font-semibold text-ink">
                        {ack.title} <span className="text-xs font-normal text-ink-muted">version {ack.version}</span>
                      </p>
                      <p className="mt-1 text-ink-muted">{ack.summary}</p>
                      <Button
                        className="mt-3 min-h-11"
                        pending={accept.isPending}
                        onPress={() => accept.mutate({ kind: ack.kind, version: ack.version })}
                      >
                        Accept {ack.title.toLowerCase()}
                      </Button>
                    </div>
                  ) : null}
                  {ack?.accepted ? (
                    <p className="ms-14 text-xs text-ink-muted">Accepted version {ack.version}.</p>
                  ) : null}
                </li>
              );
            })}
          </ul>
          {accept.error ? (
            <div className="px-5 pb-5">
              <ApiErrorView error={accept.error} title="That could not be recorded" />
            </div>
          ) : null}
        </section>

        <section className="min-w-0 overflow-hidden rounded-2xl border border-border/90 bg-surface shadow-[0_2px_8px_rgba(7,20,38,0.05)]">
          <div className="flex items-start gap-3.5 border-b border-border/70 bg-canvas/50 px-5 py-4">
            <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-xl bg-[#EFF6FF] text-[#2563EB] dark:bg-brand-50 dark:text-brand-500">
              <GitBranch aria-hidden className="size-5" />
            </span>
            <div className="min-w-0">
              <h2 className="font-serif text-[1.0625rem] font-bold leading-snug text-ink">Activation steps</h2>
              <p className="mt-0.5 text-sm text-ink-muted">Live organization readiness path</p>
            </div>
          </div>

          <div className="p-5">
            <ol className="space-y-6">
              <TimelineStep step={1} title="Trust & company verification">
                <p className="text-sm text-ink-muted">
                  {verifiedTrust} of {d.trust.length} verified
                </p>
                {!allTrustDone ? (
                  <Link
                    href="/admin/organization"
                    className="mt-1 inline-flex min-h-11 items-center text-sm font-medium text-brand-700 underline-offset-2 hover:underline dark:text-brand-500"
                  >
                    Continue company verification
                  </Link>
                ) : null}
              </TimelineStep>

              <TimelineStep step={2} title="Required setup & policies">
                <p className="text-sm text-ink-muted">
                  {doneRequired} of {d.required.length} complete
                </p>
              </TimelineStep>

              <TimelineStep step={3} title="Independent approvers">
                <p className="text-sm text-ink-muted">Status: {d.approvers.status}</p>
                {!d.approvers.done ? (
                  <Link
                    href={GOVERNANCE_HREF}
                    className="mt-1 inline-flex min-h-11 items-center text-sm font-medium text-brand-700 underline-offset-2 hover:underline dark:text-brand-500"
                  >
                    Invite or appoint approvers
                  </Link>
                ) : null}
              </TimelineStep>

              <TimelineStep step={4} title="Activate organization" last>
                {d.readiness === "ACTIVE" ? (
                  <div className="mt-2 inline-flex items-center gap-2 rounded-full bg-ok-bg px-3.5 py-1.5 text-sm font-semibold text-ok-fg">
                    <ShieldCheck aria-hidden className="size-4" />
                    This organization is active.
                  </div>
                ) : (
                  <div className="mt-2 space-y-3">
                    {!d.can_activate && reasons.length > 0 ? (
                      <div role="group" aria-labelledby="blockers-title" className="text-sm">
                        <p id="blockers-title" className="font-semibold text-ink">
                          Activation is not available yet:
                        </p>
                        <ul className="mt-1.5 list-disc space-y-1 pl-5 text-ink-muted">
                          {reasons.map((r) => {
                            const key = remediationKeyFor(r);
                            const href = key ? remediationHref(key) : null;
                            return (
                              <li key={r}>
                                {r}
                                {href ? (
                                  <>
                                    {" "}
                                    <Link
                                      className="inline-flex min-h-11 items-center font-medium text-brand-700 underline dark:text-brand-500"
                                      href={href}
                                    >
                                      Fix this
                                    </Link>
                                  </>
                                ) : null}
                              </li>
                            );
                          })}
                        </ul>
                      </div>
                    ) : null}
                    <Button
                      className="min-h-11"
                      isDisabled={!d.can_activate}
                      pending={activate.isPending}
                      onPress={() => activate.mutate(undefined)}
                      aria-describedby={!d.can_activate ? "blockers-title" : undefined}
                    >
                      Activate organization
                    </Button>
                    <p className="text-xs text-ink-muted">
                      There is no payment, plan or override shortcut. The server decides from the facts above.
                    </p>
                    {activate.error && !refusal ? (
                      <ApiErrorView error={activate.error} title="Activation did not complete" />
                    ) : null}
                    {refusal ? <Badge tone="warn">Refused by the server: {refusal.message}</Badge> : null}
                  </div>
                )}
              </TimelineStep>
            </ol>
          </div>
        </section>
      </div>
    </>
  );
}

function KpiCard({
  title,
  icon: Icon,
  note,
  children,
}: {
  title: string;
  icon: LucideIcon;
  note: string;
  children: ReactNode;
}) {
  return (
    <div className="relative overflow-hidden rounded-2xl border border-border/90 bg-surface px-5 py-4 shadow-[0_2px_8px_rgba(7,20,38,0.04)]">
      <div aria-hidden className="absolute inset-y-0 start-0 w-1 bg-[#06B6D4]" />
      <div className="flex items-center gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-[#EFF6FF] text-[#2563EB] dark:bg-brand-50 dark:text-brand-500">
          <Icon aria-hidden className="size-5" />
        </span>
        <div className="text-sm font-bold text-ink-muted">{title}</div>
      </div>
      <div className="mt-3">{children}</div>
      <p className="mt-2 text-xs text-ink-subtle">{note}</p>
    </div>
  );
}

function StatusPill({
  label,
  tone,
}: {
  label: string;
  tone: "ok" | "warn" | "info" | "danger" | "neutral";
}) {
  const styles = {
    ok: "bg-[#DCFCE7] text-[#15803D] dark:bg-ok-bg dark:text-ok-fg",
    warn: "bg-[#FEF3C7] text-[#B45309] dark:bg-warn-bg dark:text-warn-fg",
    info: "bg-[#E0F2FE] text-[#0369A1] dark:bg-info-bg dark:text-info-fg",
    danger: "bg-danger-bg text-danger-fg",
    neutral: "bg-neutral-bg text-neutral-fg",
  }[tone];

  return (
    <span className={cn("inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-3.5 py-1 text-xs font-bold", styles)}>
      {tone === "ok" ? (
        <Check aria-hidden className="size-3.5" />
      ) : tone === "warn" || tone === "danger" ? (
        <AlertTriangle aria-hidden className="size-3.5" />
      ) : null}
      {label}
    </span>
  );
}

function TimelineStep({
  step,
  title,
  last = false,
  children,
}: {
  step: number;
  title: string;
  last?: boolean;
  children: ReactNode;
}) {
  return (
    <li className="relative ps-14">
      {!last ? (
        <div aria-hidden className="absolute bottom-[-1.75rem] start-[19px] top-10 w-0.5 bg-[#06B6D4]/50" />
      ) : null}
      <div className="absolute start-0 top-0.5 flex size-9 items-center justify-center rounded-full bg-[#0F172A] text-sm font-extrabold text-white ring-[3px] ring-[#06B6D4]">
        {step}
      </div>
      <h3 className="text-base font-bold text-ink">{title}</h3>
      <div className="mt-0.5">{children}</div>
    </li>
  );
}
