"use client";

import type { DeploymentMode, TenantView } from "@zoiko/api-client";
import { Banner, ButtonLink, cn } from "@zoiko/ui";
import {
  Building2,
  ChevronRight,
  CircleCheck,
  CircleDashed,
  CircleX,
  ExternalLink,
  FileText,
  Globe,
  Layers,
  Search,
  ScanFace,
  ShieldCheck,
  TriangleAlert,
  Users,
  type LucideIcon,
} from "lucide-react";
import type { ReactNode } from "react";

import { PageHero } from "@/components/page-hero";
import { KYB_KEY, currentGrade } from "@/features/admin/company-verification/logic";
import { RegionText } from "@/features/admin/residency/region-text";
import { QueryView, useCellQuery } from "@/lib/cell";

import { type CompanyCheck, trustItem } from "./company-check";
import { type CarriedOrganization, DevelopmentNotice, DOMAINS_KEY, LIFECYCLE, lifecycleIndex, standing, useTenant } from "./shared";
import { useCompanyCheck } from "./use-company-check";

/** The deployment modes in the words the Onboarding page uses (OVERLAY-001 §3). */
const MODE_LABEL: Record<DeploymentMode, string> = {
  O0: "Native Zoiko iD",
  O1: "Authorization overlay",
  O2: "Assurance overlay",
  O3: "Federated trust overlay",
};

type Tone = "ok" | "warn" | "info" | "neutral" | "danger";
const TONE: Record<Tone, string> = {
  ok: "bg-ok-bg text-ok-fg",
  warn: "bg-warn-bg text-warn-fg",
  info: "bg-brand-50 text-brand-700",
  neutral: "bg-sunken text-ink-muted",
  danger: "bg-danger-bg text-danger-fg",
};

function Chip({ tone, children }: { tone: Tone; children: ReactNode }) {
  return <span className={cn("inline-flex whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold", TONE[tone])}>{children}</span>;
}

/** A white card with the design's tinted header: icon tile, serif title, optional subtitle. */
function Panel({ icon: Icon, title, subtitle, children, className }: { icon: LucideIcon; title: string; subtitle?: string; children: ReactNode; className?: string }) {
  return (
    <section className={cn("overflow-hidden rounded-xl border border-border bg-surface shadow-card", className)}>
      <header className="flex items-center gap-3 border-b border-border bg-canvas/60 px-4 py-3 sm:px-5">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-brand-50 text-brand-600">
          <Icon aria-hidden className="size-4" />
        </span>
        <div className="min-w-0">
          <h2 className="font-display text-base font-semibold text-ink sm:text-lg">{title}</h2>
          {subtitle ? <p className="text-xs text-ink-muted">{subtitle}</p> : null}
        </div>
      </header>
      {children}
    </section>
  );
}

function Rows({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="divide-y divide-border px-4 sm:px-5">
      {rows.map(([k, v]) => (
        <div key={k} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2.5 text-sm">
          <dt className="font-medium text-ink">{k}</dt>
          <dd className="min-w-0 text-end text-ink-muted">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

/* ----------------------------------------------------------------------------- verified company */

/** What the claim's company check says, in the page's words. Not the KYB grade (shown below as information) and not the workspace stage. */
function statusOf(c: CompanyCheck): { word: string; tone: Tone; body: string; icon: LucideIcon } {
  switch (c.state) {
    case "verified":
      return { word: "Completed", tone: "ok", icon: CircleCheck, body: "Your company check is complete, and the company can use Zoiko iD based on the current verification." };
    case "in_review":
      return { word: "In review", tone: "info", icon: CircleDashed, body: c.detail };
    case "needs_action":
      return { word: "Needs action", tone: "warn", icon: TriangleAlert, body: c.detail };
    case "restricted":
      return { word: "Restricted", tone: "danger", icon: CircleX, body: c.detail };
    case "not_started":
      return { word: "Not verified", tone: "warn", icon: TriangleAlert, body: c.detail };
    default:
      return { word: "Unknown", tone: "neutral", icon: CircleDashed, body: c.detail };
  }
}

function Overview({ tenant, development }: { tenant: TenantView; development: boolean }) {
  const company = useCompanyCheck();
  // The company grade (K0 to K4) is a separate, deeper assessment, shown as information only.
  const kyb = useCellQuery(KYB_KEY, (api) => api.kyb.assertion());
  const domains = useCellQuery(DOMAINS_KEY, (api) => api.tenant.domains());
  const apps = useCellQuery(["integration", "applications"], (api) => api.integration.applications());

  const s = statusOf(company.check);
  const grade = currentGrade(kyb.data);
  const verified = company.check.verified;
  // Only a company that has more to do is offered the verify step; once it is verified (or a person is reviewing it) the prompt is gone.
  const canVerify = !company.pending && (company.check.state === "not_started" || company.check.state === "needs_action");
  const identity = trustItem(company.setup, "person_assurance");
  const at = lifecycleIndex(tenant.status);
  const stage = at >= 0 ? (LIFECYCLE[at]?.label ?? tenant.status) : tenant.status.replace(/_/g, " ").toLowerCase();

  const domainItems = domains.data?.items ?? [];
  const domainState: [string, Tone] = domains.isPending
    ? ["…", "neutral"]
    : domainItems.some((d) => d.status === "VERIFIED")
      ? ["Completed", "ok"]
      : domainItems.some((d) => d.status === "PENDING")
        ? ["Pending", "warn"]
        : ["Not started", "neutral"];
  const appItems = (apps.data?.items ?? []).filter((a) => a.status !== "RETIRED");
  const appState: [string, Tone] = apps.isPending
    ? ["…", "neutral"]
    : appItems.some((a) => a.status === "ACTIVE")
      ? ["Completed", "ok"]
      : appItems.length
        ? ["In progress", "info"]
        : ["Not started", "neutral"];
  const onboardingState: [string, Tone] = [stage.charAt(0).toUpperCase() + stage.slice(1), tenant.status === "ACTIVE" ? "ok" : at < 0 ? "warn" : "info"];
  const StatusIcon = s.icon;

  return (
    <div className="space-y-4">
      {development ? <DevelopmentNotice /> : null}

      {/* Verification status, from the claim's company check */}
      <section
        className={cn(
          "flex flex-col gap-4 rounded-xl border p-4 sm:flex-row sm:items-center sm:p-5",
          s.tone === "ok" ? "border-ok-solid/30 bg-ok-bg/60" : s.tone === "danger" ? "border-danger-solid/30 bg-danger-bg/50" : s.tone === "warn" ? "border-warn-solid/30 bg-warn-bg/50" : "border-border bg-surface",
        )}
      >
        <div className="flex items-center gap-4">
          {company.pending ? (
            <span className="size-12 shrink-0 animate-pulse rounded-full bg-sunken" />
          ) : (
            <StatusIcon aria-hidden className={cn("size-12 shrink-0", s.tone === "ok" ? "text-ok-solid" : s.tone === "danger" ? "text-danger-solid" : s.tone === "warn" ? "text-warn-solid" : "text-ink-subtle")} strokeWidth={1.75} />
          )}
          <div className="border-s border-border ps-4">
            <p className="text-sm font-medium text-ink-muted">Verification status</p>
            <p className="font-display text-2xl font-bold leading-tight text-ink">{company.pending ? "Checking…" : s.word}</p>
          </div>
        </div>
        <p className="min-w-0 flex-1 text-sm text-ink sm:border-s sm:border-border sm:ps-4">{company.pending ? "Reading the company check." : s.body}</p>
        {/* Not verified: the button is the next step (identity first, then the company), on the page that walks them in order. */}
        <ButtonLink
          href="/admin/company-verification"
          variant={canVerify ? "primary" : "secondary"}
          size="sm"
          className={cn("min-h-10 self-start sm:self-center", !canVerify && "bg-surface")}
          icon={canVerify ? <ShieldCheck aria-hidden className="size-4" /> : <FileText aria-hidden className="size-4" />}
        >
          {canVerify ? "Verify your company" : "View verification summary"}
        </ButtonLink>
      </section>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Panel icon={Building2} title="Company identity">
          <Rows
            rows={[
              ["Company name", <span key="n" className="font-medium uppercase text-ink">{tenant.display_name}</span>],
              ["Verification type", tenant.signup_journey === "PERSONAL" && !tenant.organization_id ? "Personal" : "Company"],
              ["Mode", MODE_LABEL[tenant.deployment_mode as DeploymentMode] ?? tenant.deployment_mode],
              ["Region", <RegionText key="r" cellId={tenant.home_cell_id} />],
            ]}
          />
        </Panel>

        <Panel icon={ShieldCheck} title="Verification scope" subtitle="Checks recorded for your company.">
          <ul className="divide-y divide-border px-4 sm:px-5">
            <ScopeItem
              done={verified}
              pending={company.pending}
              title="Company verification"
              body={verified ? "The company check is complete." : company.check.detail}
            />
            <ScopeItem
              done={Boolean(identity?.done)}
              pending={company.pending}
              title="Your identity"
              body={identity?.done ? "Your own identity check is complete." : (identity?.reason ?? identity?.next_action ?? "Complete your own identity check.")}
            />
          </ul>
        </Panel>

        <Panel icon={Layers} title="Associated setup & dependencies">
          <ul className="divide-y divide-border px-4 sm:px-5">
            <SetupRow icon={Users} label="Onboarding" state={onboardingState} href="/admin/onboarding" />
            <SetupRow icon={Globe} label="Domains" state={domainState} href="/admin/domains" />
            <SetupRow icon={Layers} label="Applications" state={appState} href="/admin/applications" />
          </ul>
        </Panel>

        <Panel icon={FileText} title="Verification record">
          <Rows
            rows={[
              ["Company check", company.pending ? "…" : <Chip key="c" tone={company.check.tone}>{company.check.word}</Chip>],
              ["Company grade", kyb.isPending ? "…" : grade ? <Chip key="g" tone="neutral">{`${grade} · ${kyb.data?.now?.label ?? kyb.data?.label}`}</Chip> : "—"],
              ["Grade assessed", kyb.data?.assessed_at ? new Date(kyb.data.assessed_at).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" }) : "—"],
              ["Next recheck", kyb.data?.recheck_due ? new Date(kyb.data.recheck_due).toLocaleDateString("en-US", { dateStyle: "medium" }) : "—"],
            ]}
          />
          <p className="px-4 pt-2 text-xs text-ink-muted sm:px-5">The company grade is a separate, deeper assessment. It does not change whether the company check above is complete.</p>
          <div className="flex justify-end px-4 pb-4 pt-2 sm:px-5">
            <ButtonLink href="/admin/company-verification" variant="secondary" size="sm" className="min-h-10" icon={<ExternalLink aria-hidden className="size-4" />}>
              View record
            </ButtonLink>
          </div>
        </Panel>
      </div>
    </div>
  );
}

function ScopeItem({ done, pending, title, body }: { done: boolean; pending: boolean; title: string; body: string }) {
  return (
    <li className="flex items-start gap-3 py-3">
      {pending ? (
        <span className="mt-0.5 size-7 shrink-0 animate-pulse rounded-full bg-sunken" />
      ) : done ? (
        <CircleCheck aria-label="Done" className="mt-0.5 size-7 shrink-0 fill-ok-solid text-surface" />
      ) : (
        <CircleDashed aria-label="Not done" className="mt-0.5 size-7 shrink-0 text-ink-subtle" />
      )}
      <div className="min-w-0">
        <p className="text-sm font-semibold text-ink">{title}</p>
        <p className="text-sm text-ink-muted">{body}</p>
      </div>
    </li>
  );
}

function SetupRow({ icon: Icon, label, state, href }: { icon: LucideIcon; label: string; state: [string, Tone]; href: string }) {
  return (
    <li>
      <a href={href} className="flex items-center gap-3 py-2.5 outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-brand-500">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-brand-50 text-brand-600">
          <Icon aria-hidden className="size-4" />
        </span>
        <span className="min-w-0 flex-1 text-sm font-medium text-ink">{label}</span>
        <Chip tone={state[1]}>{state[0]}</Chip>
        <ChevronRight aria-hidden className="size-4 text-ink-subtle" />
      </a>
    </li>
  );
}

/* ---------------------------------------------------------------------------------- the page */

/** Company verification (ZID-UX-WF-013B; OVERLAY-001 §4). There is one way in, for every country: find the organization in its official register and make a
 * claim. The claim is provisional; it becomes the organization only when the entity, the applicant's identity, the authority and the screening are each
 * complete. Nothing here grants ownership from a registry match or a typed name, and nothing here calls a company verified unless its KYB grade says so. */
export function OrganizationPage({ carry }: { carry: CarriedOrganization }) {
  const tenant = useTenant();
  return (
    <div className="space-y-4">
      <PageHero icon={Building2} title="Company Verification" description="Verify your company's identity and key details to use Zoiko iD." />
      <QueryView query={tenant}>
        {(t) => {
          if (!t) return <Banner tone="warn" title="No workspace">You are not part of a workspace.</Banner>;
          const me = standing(t);
          const verifying = t.status === "DRAFT" || t.status === "ORGANIZATION_VERIFYING";
          if (!verifying) return <Overview tenant={t} development={!!carry.development} />;
          if (!me.pendingOwner) {
            return (
              <Banner tone="info" title="Verification in progress">
                The person who started the organization is verifying it. You can continue once it is verified.
              </Banner>
            );
          }
          return (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <StartCard
                n={1}
                icon={ScanFace}
                title="Verify your identity"
                lead="Your verified legal name is compared with the people the register lists for the company."
                body="Complete identity verification once. Only a commitment to your verified name is compared with the register; your documents are not shared with the company."
                action={
                  <ButtonLink href="/account/verification" variant="secondary" size="sm" className="min-h-10" icon={<ScanFace aria-hidden className="size-4" />}>
                    Verify my identity
                  </ButtonLink>
                }
              />
              <StartCard
                n={2}
                icon={Search}
                title="Find your organization"
                lead="Choose the country the company is incorporated in, search its official register and pick the right entry."
                body="Then say how you act for it and add any evidence asked for. Each check is shown on its own, and nothing is verified by searching."
                action={
                  <ButtonLink href="/admin/organization/claim" size="sm" className="min-h-10" icon={<Search aria-hidden className="size-4" />}>
                    Find my organization
                  </ButtonLink>
                }
              />
            </div>
          );
        }}
      </QueryView>
    </div>
  );
}

function StartCard({ n, icon, title, lead, body, action }: { n: number; icon: LucideIcon; title: string; lead: string; body: string; action: ReactNode }) {
  return (
    <Panel icon={icon} title={`${n}. ${title}`} subtitle={lead}>
      <div className="space-y-3 px-4 py-4 sm:px-5">
        <p className="text-sm text-ink-muted">{body}</p>
        {action}
      </div>
    </Panel>
  );
}
