"use client";

import type { BillingOverview, BillingOverviewState } from "@zoiko/api-client";
import { Badge, Banner, Button, RelativeTime, cn } from "@zoiko/ui";
import { AlertTriangle, Building2, Check, Clock, FileText, Info, Layers, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

import { QueryView, useCellQuery } from "@/lib/cell";

import { BILLING_KEY, money } from "./shared";

const STATE_THEME: Record<
  BillingOverviewState,
  {
    label: string;
    icon: LucideIcon;
    stripCls: string;
    circleCls: string;
    pillCls: string;
  }
> = {
  FREE: {
    label: "Free",
    icon: Info,
    stripCls: "border-border bg-surface",
    circleCls: "bg-ink-subtle text-white",
    pillCls: "bg-neutral-bg text-neutral-fg",
  },
  PENDING_APPROVAL: {
    label: "Pending approval",
    icon: Clock,
    stripCls: "border-[#FDE68A] bg-[#FFFBEB] dark:border-warn-fg/30 dark:bg-warn-bg",
    circleCls: "bg-[#F59E0B] text-white",
    pillCls: "bg-[#FEF3C7] text-[#B45309] dark:bg-warn-bg dark:text-warn-fg",
  },
  ACTIVE: {
    label: "Active",
    icon: Check,
    stripCls: "border-ok-fg/20 bg-ok-bg",
    circleCls: "bg-ok-solid text-white",
    pillCls: "bg-ok-fg/10 text-ok-fg",
  },
  PAST_DUE: {
    label: "Past due",
    icon: AlertTriangle,
    stripCls: "border-[#FDE68A] bg-[#FFFBEB] dark:border-warn-fg/30 dark:bg-warn-bg",
    circleCls: "bg-[#F59E0B] text-white",
    pillCls: "bg-[#FEF3C7] text-[#B45309] dark:bg-warn-bg dark:text-warn-fg",
  },
  PILOT: {
    label: "Evaluation",
    icon: Clock,
    stripCls: "border-info-fg/20 bg-info-bg",
    circleCls: "bg-info-solid text-white",
    pillCls: "bg-info-fg/10 text-info-fg",
  },
  RESTRICTED: {
    label: "Restricted",
    icon: AlertTriangle,
    stripCls: "border-danger-fg/25 bg-danger-bg",
    circleCls: "bg-danger-solid text-white",
    pillCls: "bg-danger-fg/10 text-danger-fg",
  },
};

/** B01. The server says what state the account is in and the one thing worth doing next; this page only shows it. Nothing here is a default:
 * a free account has no invoice, no price and no invented total. */
export function OverviewSection({ goto }: { goto: (tab: string) => void }) {
  const overview = useCellQuery([...BILLING_KEY, "overview"], (api) => api.billing.overview());
  return <QueryView query={overview}>{(o) => <Overview o={o} goto={goto} />}</QueryView>;
}

function Overview({ o, goto }: { o: BillingOverview; goto: (tab: string) => void }) {
  const theme = STATE_THEME[o.state];
  const StatusIcon = theme.icon;
  const act = o.next_action;

  return (
    <div className="space-y-5">
      <div className={cn("flex flex-wrap items-center gap-3 rounded-xl border px-4 py-3", theme.stripCls)}>
        <span className={cn("flex size-8 shrink-0 items-center justify-center rounded-full", theme.circleCls)}>
          <StatusIcon aria-hidden className="size-4" />
        </span>
        <span className={cn("inline-flex items-center whitespace-nowrap rounded-full px-3 py-0.5 text-xs font-semibold", theme.pillCls)}>
          {theme.label}
        </span>
        <p className="text-sm font-semibold text-ink">{o.message}</p>
        <span className="ms-auto text-xs text-ink-subtle">
          Data as of <RelativeTime value={o.as_of} />
        </span>
      </div>

      <BillingCard
        title="Next action"
        description="Only the most important valid action is offered. If there is none, this says why."
        icon={Check}
      >
        <div className="flex flex-wrap items-center justify-between gap-4">
          <p className="min-w-64 flex-1 text-sm text-ink">{act.reason}</p>
          {act.kind !== "NONE" && act.target ? (
            <Button onPress={() => goto(act.target as string)}>{act.label}</Button>
          ) : act.kind === "CONTACT_SALES" ? (
            <Banner tone="info" className="max-w-md">
              Contact your Zoiko account manager. Checkout stays closed while this is in place.
            </Banner>
          ) : (
            <span className="inline-flex items-center rounded-lg bg-sunken px-3 py-1.5 text-xs font-medium text-ink-muted">
              {act.label}
            </span>
          )}
        </div>
      </BillingCard>

      <div className="grid gap-5 lg:grid-cols-2">
        <BillingCard title="Current plan" icon={Layers}>
          <div className="mb-5 flex items-center gap-3.5 rounded-xl border border-[#DBEAFE] bg-[#F0F6FF] px-5 py-4 dark:border-brand-200/40 dark:bg-brand-50/40">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-white/80 text-[#2563EB] dark:bg-raised dark:text-brand-500">
              <Layers aria-hidden className="size-5" />
            </span>
            <div className="min-w-0">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-[#2563EB] dark:text-brand-500">Plan</div>
              <div className="mt-0.5 font-serif text-xl font-bold leading-snug text-ink sm:text-2xl">
                {o.plan.code ?? "Free (no paid plan)"}
              </div>
            </div>
          </div>
          <BillingKeyValues
            items={[
              ["Source", o.plan.source === "ORDER" ? "Signed order" : o.plan.source === "OPERATOR" ? "Set by Zoiko" : "—"],
              ["Term", o.plan.term_months ? `${o.plan.term_months} months` : "—"],
              ["Contract reference", o.plan.contract_ref ? <span className="font-mono text-xs">{o.plan.contract_ref}</span> : "—"],
              ["Effective from", o.plan.effective_from ? new Date(o.plan.effective_from).toLocaleDateString("en-GB") : "—"],
            ]}
          />
          {o.pilot ? (
            <p className="mt-4 text-sm text-ink-muted">
              Evaluation ends {o.pilot.ends_at ? new Date(o.pilot.ends_at).toLocaleDateString("en-GB") : "on its approved date"}. <strong className="text-ink">No automatic conversion.</strong>
            </p>
          ) : null}
        </BillingCard>

        <BillingCard
          title="Issuer and legal payer"
          description="The legal entities on your invoices, not the brand."
          icon={Building2}
        >
          <BillingKeyValues
            emphasizeValues
            items={[
              ["Legal payer", o.payer.legal_name ?? "Not set up"],
              ["Country", o.payer.country ?? "—"],
              ["Currency", o.payer.currency ?? "—"],
              ["Issued by", o.payer.issuer ?? "No invoice issued yet"],
            ]}
          />
        </BillingCard>
      </div>

      {o.restricted.length ? (
        <Banner tone="warn" title="Restricted right now">
          {o.restricted.join(", ")}. Sign-in and revocation are never restricted for billing.
        </Banner>
      ) : null}

      <BillingCard
        title="Recent billing activity"
        description="Real invoices only. Nothing appears here until one is issued."
        icon={FileText}
        padded={false}
      >
        {o.recent_activity.length ? (
          <ul className="divide-y divide-border">
            {o.recent_activity.map((a) => (
              <li key={a.invoice_id} className="flex flex-wrap items-center gap-3 px-6 py-3.5 text-sm">
                <span className="font-mono text-xs">{a.ref ?? "—"}</span>
                <span className="tabular font-medium text-ink">{money(a.amount, a.currency)}</span>
                <Badge tone={a.status === "PAID" ? "ok" : "warn"}>{a.status === "PAID" ? "Settled" : "Open"}</Badge>
                <span className="ms-auto text-xs text-ink-subtle">{a.at ? new Date(a.at).toLocaleDateString("en-GB") : ""}</span>
              </li>
            ))}
          </ul>
        ) : (
          <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
            <span className="flex size-12 items-center justify-center rounded-xl bg-[#EFF6FF] text-[#2563EB] dark:bg-brand-50 dark:text-brand-500">
              <FileText aria-hidden className="size-5" />
            </span>
            <h3 className="mt-4 font-serif text-lg font-bold text-ink">No invoices issued yet</h3>
            <p className="mt-1 max-w-md text-sm text-ink-muted">
              {o.state === "FREE"
                ? "Issued invoices from the platform ledger will appear here. A free account has no invoices."
                : "Issued invoices from the platform ledger will appear here."}
            </p>
          </div>
        )}
        {o.recent_activity.length ? (
          <div className="border-t border-border/60 px-6 py-3.5">
            <Button variant="secondary" onPress={() => goto("invoices")}>
              All invoices
            </Button>
          </div>
        ) : null}
      </BillingCard>
    </div>
  );
}

function BillingCard({
  title,
  description,
  icon: Icon,
  children,
  padded = true,
}: {
  title: string;
  description?: string;
  icon: LucideIcon;
  children: ReactNode;
  padded?: boolean;
}) {
  return (
    <section className="min-w-0 rounded-2xl border border-border/90 bg-surface shadow-[0_1px_3px_rgba(15,23,42,0.04)]">
      <div className="flex items-start gap-3.5 border-b border-border/60 px-6 py-4">
        <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-lg bg-[#EFF6FF] text-[#2563EB] dark:bg-brand-50 dark:text-brand-500">
          <Icon aria-hidden className="size-4" />
        </span>
        <div className="min-w-0">
          <h2 className="font-serif text-[18px] font-bold leading-snug text-ink">{title}</h2>
          {description ? <p className="mt-0.5 text-xs text-ink-muted sm:text-sm">{description}</p> : null}
        </div>
      </div>
      <div className={padded ? "p-6" : undefined}>{children}</div>
    </section>
  );
}

function BillingKeyValues({
  items,
  emphasizeValues = false,
}: {
  items: [ReactNode, ReactNode][];
  emphasizeValues?: boolean;
}) {
  return (
    <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
      {items.map(([label, value], i) => (
        <div key={i} className="min-w-0">
          <dt className="text-[11px] font-semibold uppercase tracking-wider text-ink-subtle">{label}</dt>
          <dd className={cn("mt-1 break-words text-sm text-ink", emphasizeValues ? "font-semibold" : "font-medium")}>
            {value ?? <span className="text-ink-subtle">—</span>}
          </dd>
        </div>
      ))}
    </dl>
  );
}
