"use client";

import type { TenantView } from "@zoiko/api-client";
import { Banner, ButtonLink, Card, cn, type EnvironmentKind } from "@zoiko/ui";
import {
  ArrowRight,
  Building2,
  CheckCircle2,
  Circle,
  ExternalLink,
  FlaskConical,
  Globe,
  KeyRound,
  Layers,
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

import { PageHero } from "@/components/page-hero";
import { PendingInvitation } from "@/features/account/invitation";
import { ApprovalsWaiting } from "@/features/approvals/guided-approval";
import { DevelopmentNotice, LIFECYCLE, lifecycleIndex, standing, useTenant } from "@/features/onboarding/shared";
import { QueryView, useCellQuery } from "@/lib/cell";

import { companySteps, verificationState, type CompanyStep } from "./company-steps";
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
    <span className={cn("flex size-12 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-600", className)}>
      <Icon aria-hidden className="size-6" />
    </span>
  );
}

function Panel({ className, children }: { className?: string; children: ReactNode }) {
  return <section className={cn("rounded-xl border border-border bg-surface shadow-card", className)}>{children}</section>;
}

function EnvPill({ environment }: { environment: EnvironmentKind }) {
  const prod = environment === "production";
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold uppercase tracking-wide",
        prod ? "bg-env-pill/20 text-env-pill-fg" : "border border-dashed border-border-strong bg-sunken text-ink-muted",
      )}
    >
      {prod ? <Layers aria-hidden className="size-3.5" /> : <FlaskConical aria-hidden className="size-3.5" />}
      {environment}
    </span>
  );
}

function StateChip({ label, tone }: { label: string; tone: "neutral" | "info" | "ok" | "warn" }) {
  const cls = {
    neutral: "bg-sunken text-ink",
    info: "bg-info-bg text-info-fg",
    ok: "bg-ok-bg text-ok-fg",
    warn: "bg-warn-bg text-warn-fg",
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

  const joined = (members.data?.items ?? []).filter((m) => m.progress === "ACTIVE").length;
  const verifiedDomains = (domains.data?.items ?? []).filter((d) => d.status === "VERIFIED").length;
  const verification = verificationState(tenant.status);
  const steps = companySteps({ status: tenant.status, domains: domains.data?.items, apps: apps.data?.items, connectors: connectors.data?.items });
  const loadingSteps = domains.isPending || apps.isPending || connectors.isPending;
  const complete = steps.filter((s) => s.done).length;
  const next = steps.find((s) => !s.done);

  return (
    <div className="space-y-5">
      {/* Company summary row */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-[1.6fr_1fr_1fr_1fr]">
        <Panel className="flex items-center gap-4 p-4 sm:col-span-2 xl:col-span-1">
          <Tile icon={Building2} />
          <div className="min-w-0 flex-1 border-s border-border ps-4">
            <p className="text-sm text-ink-muted">Tenant</p>
            <p className="truncate text-xl font-bold uppercase text-ink">{tenant.display_name}</p>
            <p className="text-sm text-ink-muted">{ENV_LABEL[environment] ?? environment}</p>
          </div>
          <EnvPill environment={environment} />
        </Panel>
        <SummaryCard icon={Users} label="Team" href="/admin/team" value={members.isPending ? <Skeleton className="h-7 w-8" /> : joined} note={joined === 1 ? "Member" : "Members"} />
        <SummaryCard icon={Globe} label="Domains" href="/admin/domains" value={domains.isPending ? <Skeleton className="h-7 w-8" /> : verifiedDomains} note="Verified" />
        <SummaryCard icon={ShieldCheck} label="Verification" href="/admin/organization" value={<StateChip {...verification} />} />
      </div>

      <RecoveryPrompt />

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1.75fr)_minmax(0,1fr)]">
        {/* Onboarding checklist */}
        <Panel className="p-5">
          <header className="flex flex-wrap items-start gap-3 border-b border-border pb-4">
            <Rocket aria-hidden className="mt-0.5 size-7 shrink-0 text-brand-600" />
            <div className="min-w-0 flex-1">
              <h2 className="text-xl font-bold text-ink">Onboarding progress</h2>
              <p className="text-sm text-ink-muted">Set up your company for identity verification and access to Zoiko iD.</p>
            </div>
            <span className="rounded-full bg-sunken px-3 py-1 text-sm font-semibold text-ink">
              {loadingSteps ? "Checking…" : `${complete} of ${steps.length} complete`}
            </span>
          </header>
          <ol className="mt-3 space-y-1" aria-label="Onboarding steps">
            {steps.map((s, i) => (
              <StepRow key={s.id} step={s} n={i + 1} current={!loadingSteps && s.id === next?.id} last={i === steps.length - 1} />
            ))}
          </ol>
        </Panel>

        <div className="space-y-5">
          {/* Next required action */}
          <Panel className="p-5">
            <header className="flex items-center gap-3 border-b border-border pb-3">
              <Target aria-hidden className="size-7 text-brand-600" />
              <h2 className="text-lg font-bold text-ink">Next required action</h2>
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
                  className="mt-4 inline-flex h-11 items-center gap-2 rounded-control bg-brand-600 px-5 text-[0.95rem] font-semibold text-on-brand shadow-sm outline-none hover:bg-brand-700 focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2"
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
          <Panel className="p-5">
            <div className="flex flex-wrap items-center gap-3">
              <ShieldCheck aria-hidden className="size-7 text-brand-600" />
              <h2 className="flex-1 text-lg font-bold text-ink">Verification status</h2>
              <StateChip {...verification} />
            </div>
            <p className="mt-3 text-sm text-ink-muted">
              {verification.label === "Verified"
                ? "Your company is verified against its official register."
                : verification.label === "In progress"
                  ? "Company verification is under way. Finish the remaining checks to unlock more features."
                  : verification.label === "Not started"
                    ? "Complete company verification to unlock more features, including domain verification."
                    : `Your workspace is ${verification.label.toLowerCase()}. An owner can see why in Onboarding.`}
            </p>
            {verification.label !== "Verified" ? (
              <a href="/admin/organization" className="mt-3 inline-flex items-center gap-1 text-sm font-medium text-brand-600 hover:underline">
                Open company verification <ArrowRight aria-hidden className="size-4" />
              </a>
            ) : null}
          </Panel>

          {/* Team */}
          <Panel className="flex flex-wrap items-center gap-4 p-5">
            <Users aria-hidden className="size-7 text-brand-600" />
            <div className="min-w-0 flex-1">
              <h2 className="text-lg font-bold text-ink">Team</h2>
              <p className="text-sm text-ink-muted">{members.isPending ? "…" : `${joined} member${joined === 1 ? "" : "s"}`}</p>
            </div>
            <a
              href="/admin/team"
              className="inline-flex h-10 items-center gap-2 rounded-control border border-border-strong bg-surface px-3.5 text-sm font-semibold text-ink outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-brand-500"
            >
              Manage team <ExternalLink aria-hidden className="size-4" />
            </a>
          </Panel>
        </div>
      </div>
    </div>
  );
}

function SummaryCard({ icon, label, value, note, href }: { icon: LucideIcon; label: string; value: ReactNode; note?: string; href: string }) {
  return (
    <a href={href} className="flex items-center gap-4 rounded-xl border border-border bg-surface p-4 shadow-card outline-none transition-shadow hover:shadow-pop focus-visible:ring-2 focus-visible:ring-brand-500">
      <Tile icon={icon} className="bg-transparent" />
      <span className="min-w-0 flex-1 border-s border-border ps-4">
        <span className="block font-semibold text-ink">{label}</span>
        <span className="tabular mt-0.5 block text-2xl font-bold text-ink">{value}</span>
        {note ? <span className="block text-sm text-ink-muted">{note}</span> : null}
      </span>
    </a>
  );
}

function StepRow({ step, n, current, last }: { step: CompanyStep; n: number; current: boolean; last: boolean }) {
  return (
    <li className={cn("relative flex items-center gap-4 rounded-lg px-3 py-3", current && "bg-brand-50")}>
      {!last ? <span aria-hidden className="absolute start-[1.85rem] top-11 h-[calc(100%-1.5rem)] w-px bg-border" /> : null}
      <span
        className={cn(
          "relative z-10 flex size-8 shrink-0 items-center justify-center rounded-full border-2 text-sm font-semibold",
          step.done ? "border-ok-solid bg-ok-bg text-ok-fg" : current ? "border-brand-600 bg-surface text-brand-700" : "border-border-strong bg-surface text-ink-muted",
        )}
      >
        {step.done ? <CheckCircle2 aria-hidden className="size-4" /> : n}
        <span className="sr-only">{step.done ? " (done)" : current ? " (next)" : ""}</span>
      </span>
      <div className="min-w-0 flex-1">
        <p className={cn("font-semibold", step.done ? "text-ink-muted" : "text-ink")}>{step.title}</p>
        <p className="text-sm text-ink-muted">{step.description}</p>
      </div>
      {step.done ? (
        <span className="inline-flex items-center gap-1 text-sm font-medium text-ok-fg">
          <CheckCircle2 aria-hidden className="size-4" /> Done
        </span>
      ) : (
        <a
          href={step.href}
          className={cn(
            "inline-flex h-9 shrink-0 items-center rounded-control px-4 text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-brand-500",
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
function RecoveryPrompt() {
  const passkeys = useCellQuery(["authn", "authenticators"], (api) => api.me.authenticators());
  const codes = useCellQuery(["authn", "recovery-status"], (api) => api.me.recoveryCodeStatus());
  const [dismissed, setDismissed] = useState(false);
  const active = (passkeys.data?.items ?? []).filter((a) => a.status === "ACTIVE").length;
  if (dismissed || !passkeys.data || !codes.data || active !== 1 || codes.data.codes_remaining > 0) return null; // the warning is about a single passkey; none at all is a different story
  return (
    <div role="status" className="flex flex-wrap items-center gap-4 rounded-xl border border-warn-solid/40 bg-warn-bg px-5 py-4">
      <TriangleAlert aria-hidden className="size-8 shrink-0 text-warn-solid" />
      <div className="min-w-0 flex-1">
        <p className="font-bold text-ink">Passkey recovery not enabled</p>
        <p className="text-sm text-ink">No recovery codes are set and you have one passkey. If you lose it, you could be locked out of your account.</p>
      </div>
      <a
        href="/account/recovery"
        className="inline-flex h-10 items-center rounded-control border border-border bg-surface px-4 text-sm font-semibold text-ink outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-brand-500"
      >
        Set up recovery codes
      </a>
      <button
        type="button"
        aria-label="Dismiss for now"
        onClick={() => setDismissed(true)}
        className="rounded-md p-1 text-ink outline-none hover:bg-warn-solid/10 focus-visible:ring-2 focus-visible:ring-brand-500"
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
                    My account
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
                title={me.isAdmin ? "Company Overview" : t.display_name}
                description={me.isAdmin ? "Your company, onboarding progress and what to do next." : `Workspace ${t.tenant_slug}`}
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
                        My account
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
          <li>Manage your passkeys, sessions and privacy under My account.</li>
          <li>Verify your identity only when something asks for it (a verified-person badge, or to claim an organization).</li>
          <li>If you are invited to an organization, the invitation appears here for you to accept or decline.</li>
        </ul>
        <div className="flex flex-wrap gap-2">
          <ButtonLink href="/account" variant="secondary" icon={<KeyRound aria-hidden className="size-4" />}>
            My account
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
