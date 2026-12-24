"use client";

import type { TenantView } from "@zoiko/api-client";
import { Banner, ButtonLink, Card, cn, type EnvironmentKind } from "@zoiko/ui";
import {
  ArrowRight,
  Building2,
  CheckCircle2,
  Circle,
  ExternalLink,
  Globe,
  KeyRound,
  PartyPopper,
  Rocket,
  ShieldCheck,
  Target,
  TriangleAlert,
  Users,
  X,
  type LucideIcon,
} from "lucide-react";
import { useState, type ReactNode } from "react";

import { EnvPill } from "@/components/env-pill";
import { PageHero } from "@/components/page-hero";
import { PendingInvitation } from "@/features/account/invitation";
import { ApprovalsWaiting } from "@/features/approvals/guided-approval";
import { DevelopmentNotice, LIFECYCLE, lifecycleIndex, standing, useTenant } from "@/features/onboarding/shared";
import { useCompanyCheck } from "@/features/onboarding/use-company-check";
import { QueryView, useCellQuery } from "@/lib/cell";

import { companySteps, type CompanyStep } from "./company-steps";
import { MemberHome } from "./member-home";

const ENV_LABEL: Record<EnvironmentKind, string> = { production: "Production", sandbox: "Sandbox", test: "Test", development: "Development" };

/** The lifecycle as a horizontal stepper (OVERLAY-001 §2), for people who are not administrators. */
function Lifecycle({ tenant }: { tenant: TenantView }) {
  const at = lifecycleIndex(tenant.status);
  const off = at < 0; // BLOCKED, SUSPENDED, OFFBOARDING, CLOSED
  return (
    <Card title="Where your company is" description={off ? undefined : LIFECYCLE[at]?.meaning}>
      {off ? (
        <Banner tone="warn" title={`Workspace ${tenant.status.toLowerCase()}`}>
          The workspace is off the normal onboarding path. An owner can see why under Team &amp; invitations and the audit log.
        </Banner>
      ) : (
        <ol className="flex flex-wrap items-center gap-2" aria-label="Onboarding lifecycle">
          {LIFECYCLE.map((s, i) => {
            const done = i < at;
            const current = i === at;
            return (
              <li key={s.status} className="flex items-center gap-2">
                <span
                  aria-current={current ? "step" : undefined}
                  className={
                    current
                      ? "flex items-center gap-1.5 rounded-full bg-brand-50 px-3 py-1 text-xs font-semibold text-brand-700"
                      : done
                        ? "flex items-center gap-1.5 rounded-full bg-ok-bg px-3 py-1 text-xs font-medium text-ok-fg"
                        : "flex items-center gap-1.5 rounded-full bg-hover px-3 py-1 text-xs text-ink-subtle"
                  }
                >
                  {done ? <CheckCircle2 aria-hidden className="size-3.5" /> : <Circle aria-hidden className="size-3.5" />}
                  {s.label}
                </span>
                {i < LIFECYCLE.length - 1 ? <span aria-hidden className="h-px w-3 bg-border" /> : null}
              </li>
            );
          })}
        </ol>
      )}
    </Card>
  );
}

/* --------------------------------------------------------------------------------------- pieces */

function Tile({ icon: Icon, className }: { icon: LucideIcon; className?: string }) {
  return (
    <span className={cn("flex size-10 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-600", className)}>
      <Icon aria-hidden className="size-5" />
    </span>
  );
}

function Panel({ className, children }: { className?: string; children: ReactNode }) {
  return <section className={cn("rounded-xl border border-border bg-surface shadow-card", className)}>{children}</section>;
}

function StateChip({ label, tone }: { label: string; tone: "neutral" | "info" | "ok" | "warn" | "danger" }) {
  const cls = {
    neutral: "bg-sunken text-ink",
    info: "bg-info-bg text-info-fg",
    ok: "bg-ok-bg text-ok-fg",
    warn: "bg-warn-bg text-warn-fg",
    danger: "bg-danger-bg text-danger-fg",
  }[tone];
  return <span className={cn("inline-flex whitespace-nowrap rounded-full px-3 py-1 text-sm font-semibold", cls)}>{label}</span>;
}

function Skeleton({ className }: { className?: string }) {
  return <span className={cn("inline-block animate-pulse rounded bg-sunken", className)} />;
}

/* ------------------------------------------------------------------------------- admin overview */

function AdminOverview({ tenant, environment }: { tenant: TenantView; environment: EnvironmentKind }) {
  const members = useCellQuery(["tenant", "members"], (api) => api.tenant.members());
  const domains = useCellQuery(["tenant", "domains"], (api) => api.tenant.domains());
  const apps = useCellQuery(["integration", "applications"], (api) => api.integration.applications());
  const connectors = useCellQuery(["integration", "connectors"], (api) => api.integration.connectors());
  // Whether the company is verified: the company check of the latest claim, as the server reports it (the same answer as the Organization Setup page).
  const company = useCompanyCheck();

  const joined = (members.data?.items ?? []).filter((m) => m.progress === "ACTIVE").length;
  const verifiedDomains = (domains.data?.items ?? []).filter((d) => d.status === "VERIFIED").length;
  const steps = companySteps({ status: tenant.status, companyVerified: company.check.verified, domains: domains.data?.items, apps: apps.data?.items, connectors: connectors.data?.items });
  const loadingSteps = domains.isPending || apps.isPending || connectors.isPending || company.pending;
  const complete = steps.filter((s) => s.done).length;
  const next = steps.find((s) => !s.done);

  return (
    <div className="space-y-4">
      {/* Company summary row */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 xl:grid-cols-[1.6fr_1fr_1fr_1fr]">
        <Panel className="col-span-2 flex items-center gap-3 p-3.5 sm:col-span-3 sm:p-4 xl:col-span-1">
          <Tile icon={Building2} />
          <div className="min-w-0 flex-1 border-s border-border ps-4">
            <p className="text-sm text-ink-muted">Workspace</p>
            <p className="truncate text-lg font-bold uppercase text-ink">{tenant.display_name}</p>
            <p className="hidden text-sm text-ink-muted sm:block">{ENV_LABEL[environment] ?? environment}</p>
            <EnvPill environment={environment} className="mt-1.5 sm:hidden" />
          </div>
          <EnvPill environment={environment} className="hidden sm:inline-flex" />
        </Panel>
        <SummaryCard icon={Users} label="Team" href="/admin/team" value={members.isPending ? <Skeleton className="h-7 w-8" /> : joined} note={joined === 1 ? "Member" : "Members"} />
        <SummaryCard icon={Globe} label="Domains" href="/admin/domains" value={domains.isPending ? <Skeleton className="h-7 w-8" /> : verifiedDomains} note="Verified" />
        <SummaryCard className="col-span-2 sm:col-span-1" icon={ShieldCheck} label="Verification" href="/admin/organization" value={company.pending ? <Skeleton className="h-7 w-24" /> : <StateChip label={company.check.word} tone={company.check.tone} />} />
      </div>

      <RecoveryPrompt />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-[minmax(0,1.75fr)_minmax(0,1fr)] xl:items-start">
        {/* Onboarding checklist */}
        <Panel className="order-2 p-4 sm:col-span-2 sm:p-5 xl:order-none xl:col-span-1 xl:col-start-1 xl:row-span-3 xl:row-start-1">
          <header className="flex flex-wrap items-start gap-x-3 gap-y-2 border-b border-border pb-4">
            <Rocket aria-hidden className="mt-0.5 size-6 shrink-0 text-brand-600" />
            <div className="min-w-0 flex-1 basis-44">
              <h2 className="text-lg font-bold text-ink">Onboarding progress</h2>
              <p className="text-sm text-ink-muted">Set up your company for identity verification and access to Zoiko iD.</p>
            </div>
            <span className="ms-9 rounded-full bg-sunken px-3 py-1 text-sm font-semibold text-ink sm:ms-0">
              {loadingSteps ? "Checking…" : `${complete} of ${steps.length} complete`}
            </span>
          </header>
          <ol className="mt-3 space-y-1" aria-label="Onboarding steps">
            {steps.map((s, i) => (
              <StepRow key={s.id} step={s} n={i + 1} current={!loadingSteps && s.id === next?.id} last={i === steps.length - 1} />
            ))}
          </ol>
        </Panel>

          {/* Next required action */}
          <Panel className="order-1 p-4 sm:col-span-2 sm:p-5 xl:order-none xl:col-span-1 xl:col-start-2 xl:row-start-1">
            <header className="flex items-center gap-3 border-b border-border pb-3">
              <Target aria-hidden className="size-6 text-brand-600" />
              <h2 className="text-base font-bold text-ink">Next required action</h2>
            </header>
            {loadingSteps ? (
              <div className="mt-4 space-y-2">
                <Skeleton className="h-5 w-40" />
                <Skeleton className="h-4 w-64" />
              </div>
            ) : next ? (
              <div className="mt-4">
                <p className="text-base font-semibold text-ink">{next.title}</p>
                <p className="mt-1 text-sm text-ink-muted">{next.description}</p>
                <a
                  href={next.href}
                  className="mt-4 inline-flex h-10 items-center gap-2 rounded-control bg-brand-600 px-4 text-sm font-semibold text-on-brand shadow-sm outline-none hover:bg-brand-700 focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2"
                >
                  Do this <ArrowRight aria-hidden className="size-4" />
                </a>
              </div>
            ) : (
              <div className="mt-4 flex items-start gap-3">
                <CheckCircle2 aria-hidden className="size-6 shrink-0 text-ok-solid" />
                <p className="text-sm text-ink">Every onboarding step is complete. Your company is live.</p>
              </div>
            )}
          </Panel>

          {/* Verification status */}
          <Panel className="order-3 p-4 sm:p-5 xl:order-none xl:col-start-2 xl:row-start-2">
            <div className="flex items-start gap-3">
              <ShieldCheck aria-hidden className="mt-0.5 size-6 shrink-0 text-brand-600" />
              <div className="min-w-0 flex-1">
                <h2 className="text-base font-bold text-ink">Verification status</h2>
                {/* Under the title on narrow cards, at the right edge once the card is wide enough for both */}
                <div className="mt-1.5 xl:hidden">{company.pending ? <Skeleton className="h-7 w-24" /> : <StateChip label={company.check.word} tone={company.check.tone} />}</div>
              </div>
              <div className="hidden xl:block">{company.pending ? <Skeleton className="h-7 w-24" /> : <StateChip label={company.check.word} tone={company.check.tone} />}</div>
            </div>
            <p className="mt-3 text-sm text-ink-muted">{company.pending ? "Checking the company check…" : company.check.detail}</p>
            <a href="/admin/company-verification" className="mt-3 inline-flex items-center gap-1 text-sm font-medium text-brand-600 hover:underline">
              {company.check.verified ? "View company verification" : "Open company verification"} <ArrowRight aria-hidden className="size-4" />
            </a>
          </Panel>

          {/* Team */}
          <Panel className="order-4 flex flex-wrap items-center gap-3 p-4 sm:p-5 xl:order-none xl:col-start-2 xl:row-start-3">
            <Users aria-hidden className="size-6 text-brand-600" />
            <div className="min-w-0 flex-1 basis-28">
              <h2 className="text-base font-bold text-ink">Team</h2>
              <p className="text-sm text-ink-muted">{members.isPending ? "…" : `${joined} member${joined === 1 ? "" : "s"}`}</p>
            </div>
            <a
              href="/admin/team"
              className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-control border border-border-strong bg-surface px-3.5 text-sm font-semibold text-ink outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-brand-500 sm:w-auto"
            >
              Manage team <ExternalLink aria-hidden className="size-4" />
            </a>
          </Panel>
      </div>
    </div>
  );
}

function SummaryCard({ icon, label, value, note, href, className }: { icon: LucideIcon; label: string; value: ReactNode; note?: string; href: string; className?: string }) {
  return (
    <a href={href} className={cn("flex flex-col items-start gap-2 rounded-xl border border-border bg-surface p-3.5 shadow-card outline-none transition-shadow hover:shadow-pop focus-visible:ring-2 focus-visible:ring-brand-500 md:flex-row md:items-center md:gap-3 md:p-4", className)}>
      <Tile icon={icon} className="size-9 bg-brand-50 md:size-10 md:bg-transparent" />
      <span className="min-w-0 md:flex-1 md:border-s md:border-border md:ps-4">
        <span className="block text-sm font-semibold text-ink sm:text-base">{label}</span>
        <span className="tabular mt-0.5 block text-xl font-bold text-ink">{value}</span>
        {note ? <span className="block text-sm text-ink-muted">{note}</span> : null}
      </span>
    </a>
  );
}

function StepRow({ step, n, current, last }: { step: CompanyStep; n: number; current: boolean; last: boolean }) {
  return (
    <li className={cn("relative flex flex-wrap items-start gap-x-3 gap-y-2 rounded-lg px-2.5 py-2", current && "bg-brand-50")}>
      {!last ? <span aria-hidden className="absolute start-[1.5rem] top-[2.375rem] h-[calc(100%-1.5rem)] w-px bg-border" /> : null}
      <span
        className={cn(
          "relative z-10 mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full border-2 text-xs font-semibold",
          step.done ? "border-ok-solid bg-ok-bg text-ok-fg" : current ? "border-brand-600 bg-surface text-brand-700" : "border-border-strong bg-surface text-ink-muted",
        )}
      >
        {step.done ? <CheckCircle2 aria-hidden className="size-4" /> : n}
        <span className="sr-only">{step.done ? " (done)" : current ? " (next)" : ""}</span>
      </span>
      <div className="min-w-0 flex-1 basis-40">
        <p className={cn("text-sm font-semibold sm:text-base", step.done ? "text-ink-muted" : "text-ink")}>{step.title}</p>
        <p className="text-xs text-ink-muted sm:text-sm">{step.description}</p>
      </div>
      {step.done ? (
        <span className="order-last inline-flex basis-full items-center gap-1 ps-10 text-sm font-medium text-ok-fg sm:order-none sm:basis-auto sm:self-center sm:ps-0">
          <CheckCircle2 aria-hidden className="size-4" /> Done
        </span>
      ) : (
        <a
          href={step.href}
          className={cn(
            "order-last inline-flex h-9 shrink-0 items-center rounded-control px-4 text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-brand-500 sm:order-none sm:self-center",
            current ? "bg-brand-600 text-on-brand hover:bg-brand-700" : "border border-border-strong bg-surface text-ink hover:bg-hover",
          )}
        >
          Do this
        </a>
      )}
    </li>
  );
}

/** A founder with one passkey and no recovery codes can lock the whole company out by losing one device (AUTH-001
 * recovery): until there is a second passkey or recovery codes, say so. Dismissing hides it until the page is opened
 * again (nothing is kept in web storage, §29), so the reminder returns until it is fixed. */
let recoveryPromptClosed = false;
function RecoveryPrompt() {
  const passkeys = useCellQuery(["authn", "authenticators"], (api) => api.me.authenticators());
  const codes = useCellQuery(["authn", "recovery-status"], (api) => api.me.recoveryCodeStatus());
  const [dismissed, setDismissedNow] = useState(recoveryPromptClosed);
  const setDismissed = (v: boolean) => {
    recoveryPromptClosed = v; // kept for the session so it stays closed when you come back to this page
    setDismissedNow(v);
  };
  const active = (passkeys.data?.items ?? []).filter((a) => a.status === "ACTIVE").length;
  if (dismissed || !passkeys.data || !codes.data || active !== 1 || codes.data.codes_remaining > 0) return null; // the warning is about a single passkey; none at all is a different story
  return (
    <div role="status" className="relative rounded-xl border border-warn-solid/40 bg-warn-bg p-4 pe-11 sm:flex sm:items-center sm:gap-4 sm:px-5">
      <div className="flex items-start gap-3 sm:flex-1 sm:items-center">
        <TriangleAlert aria-hidden className="size-6 shrink-0 text-warn-solid" />
        <div className="min-w-0">
          <p className="font-bold text-ink">Passkey recovery not enabled</p>
          <p className="text-sm text-ink">No recovery codes are set and you have one passkey. If you lose it, you could be locked out of your account.</p>
        </div>
      </div>
      <a
        href="/account/recovery"
        className="mt-3 inline-flex h-10 w-full items-center justify-center rounded-control border border-border bg-surface px-4 text-sm font-semibold text-ink outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-brand-500 sm:mt-0 sm:w-auto sm:shrink-0"
      >
        Set up recovery codes
      </a>
      <button
        type="button"
        aria-label="Dismiss for now"
        onClick={() => setDismissed(true)}
        className="absolute end-2 top-2 rounded-md p-1.5 text-ink outline-none hover:bg-warn-solid/10 focus-visible:ring-2 focus-visible:ring-brand-500 sm:static sm:shrink-0"
      >
        <X aria-hidden className="size-5" />
      </button>
    </div>
  );
}

/* ------------------------------------------------------------------------------------ the page */

/** Landing page (UX-001 §5, §31): exception-led - what the company's state is and what to do next. */
export function OverviewPage({ welcome, carry, environment }: { welcome: boolean; carry: string; environment: EnvironmentKind }) {
  const tenant = useTenant();
  return (
    <div className="space-y-6">
      <QueryView query={tenant}>
        {(t) => {
          if (!t) {
            return (
              <>
                <PageHero icon={Building2} title="Overview" description="Your Zoiko iD account." />
                <Banner tone="info" title="No company workspace">
                  You are signed in, but not part of a company workspace. Manage your passkeys and sessions under{" "}
                  <a href="/account" className="font-medium text-brand-700 hover:underline">
                    Profile
                  </a>
                  .
                </Banner>
              </>
            );
          }
          const me = standing(t);
          const memberHome = me.isMember && !me.personal && !me.invited && me.roleLabel !== null;
          return (
            <>
              <PageHero
                icon={Building2}
                title={me.isAdmin ? "Company Overview" : "Overview"}
                description={me.isAdmin ? "Your company, onboarding progress and what to do next." : `${t.display_name} workspace`}
              />
              <PendingInvitation autoJoin={welcome} />
              {/* Administrators see it inside the overview, under the company summary, as the design places it. */}
              {memberHome || me.isAdmin ? null : <RecoveryPrompt />}
              {welcome && carry.includes("org=dev") ? <DevelopmentNotice /> : null}
              {welcome && me.pendingOwner && !me.personal ? (
                <Banner tone="ok" icon={PartyPopper} title="Your passkey is set up">
                  Next, verify your organization so you become its owner.
                </Banner>
              ) : null}
              {me.personal ? <PersonalWorkspace /> : null}
              {me.pendingOwner && !me.personal ? (
                <>
                  <Card title="Verify your organization" description="Your account is active. The organization is not established until it is verified against its official register.">
                    <div className="space-y-3">
                      <p className="text-sm text-ink-muted">
                        Find the organization in its register, show how you act for it and complete your identity check. Each check is tracked on its own, and you
                        become the owner only when all of them are complete.
                      </p>
                      <ButtonLink href={`/admin/organization${carry ? `?${carry}` : ""}`} icon={<Building2 aria-hidden className="size-4" />}>
                        Start verification
                      </ButtonLink>
                    </div>
                  </Card>
                </>
              ) : null}
              {me.isAdmin ? <ApprovalsWaiting compact /> : null}
              {me.isAdmin ? <AdminOverview tenant={t} environment={environment} /> : null}
              {memberHome ? <MemberHome tenant={t} roleLabel={me.roleLabel ?? "Member"} /> : null}
              {!memberHome && !me.isAdmin && (!me.pendingOwner || me.personal) && !me.invited ? (
                <>
                  <Lifecycle tenant={t} />
                  <Card title="Your account">
                    <p className="text-sm text-ink-muted">
                      Manage your passkeys, sessions and privacy under{" "}
                      <a href="/account" className="font-medium text-brand-700 hover:underline">
                        Profile
                      </a>
                      .
                    </p>
                  </Card>
                </>
              ) : null}
            </>
          );
        }}
      </QueryView>
    </div>
  );
}

/** WF-13A S5: a personal workspace. The account is active; identity is not verified and nothing here asks for it. An organization can be added later, from the claim flow. */
function PersonalWorkspace() {
  return (
    <Card title="Your personal workspace" description="Your account is active. It is not identity verified, and nothing here requires it.">
      <div className="space-y-3">
        <ul className="space-y-1 text-sm text-ink-muted">
          <li>Manage your passkeys, sessions and privacy under Profile.</li>
          <li>Verify your identity only when something asks for it (a verified-person badge, or to claim an organization).</li>
          <li>If you are invited to an organization, the invitation appears here for you to accept or decline.</li>
        </ul>
        <div className="flex flex-wrap gap-2">
          <ButtonLink href="/account" variant="secondary" icon={<KeyRound aria-hidden className="size-4" />}>
            Profile
          </ButtonLink>
          <ButtonLink href="/account/verification" variant="secondary" icon={<CheckCircle2 aria-hidden className="size-4" />}>
            Verify my identity
          </ButtonLink>
          <ButtonLink href="/admin/organization" variant="ghost" icon={<Building2 aria-hidden className="size-4" />}>
            Add an organization
          </ButtonLink>
        </div>
      </div>
    </Card>
  );
}
