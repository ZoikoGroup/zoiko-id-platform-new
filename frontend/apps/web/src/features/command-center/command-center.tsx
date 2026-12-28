"use client";

import { PageHeader, Select, TextField } from "@zoiko/ui";
import { CalendarDays, FileText, Globe, LayoutDashboard, Search, ServerCog, TriangleAlert, Webhook, Check, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";

import { defaultWindow, rangeLabel, shortLabel, timezoneOptions, VIEWS, type ViewSlug, type WindowState } from "./logic";
import { MetaChip } from "./parts";
import {
  DeliveryView,
  FailuresHero,
  FailuresNotice,
  FailuresView,
  OverviewHero,
  OverviewNotice,
  OverviewView,
  ProvidersView,
  ReportsView,
  useOverview,
} from "./views";

const TAB_ICON: Record<ViewSlug, LucideIcon> = {
  overview: LayoutDashboard,
  failures: Search,
  providers: ServerCog,
  delivery: Webhook,
  reports: FileText,
};

/** The page's own tabs: one link per view, so each view keeps its own address. */
function ViewTabs({ view }: { view: ViewSlug }) {
  return (
    <nav aria-label="Command Center views" className="overflow-x-auto">
      <ul className="inline-flex min-w-full gap-1 rounded-2xl border border-border bg-surface p-1.5 shadow-card sm:min-w-0">
        {VIEWS.map((v) => {
          const Icon = TAB_ICON[v.slug];
          const current = v.slug === view;
          return (
            <li key={v.slug}>
              <Link
                href={`/verify-api/command-center/${v.slug}`}
                aria-current={current ? "page" : undefined}
                className={`inline-flex min-h-10 items-center gap-2 whitespace-nowrap rounded-xl px-4 text-sm font-semibold focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:outline-none ${
                  current ? "bg-brand-600 text-on-brand shadow-sm" : "text-ink-muted hover:bg-hover hover:text-ink"
                }`}
              >
                <Icon aria-hidden className="size-4" />
                {v.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/** What the page is showing: environment, dates and whether the data is live. The dates are the reader's own; the environment and data quality come from the overview response. */
function Chips({ w }: { w: WindowState }) {
  const o = useOverview(w).data;
  const quality = o ? shortLabel(o.quality, o.scope.data_label) : null;
  const env = o ? (o.scope.data_label === "SANDBOX" ? "Sandbox" : o.scope.environment.replace(/^\w/, (c) => c.toUpperCase())) : null;
  return (
    <>
      {env ? <MetaChip icon={Globe}>{env}</MetaChip> : null}
      <MetaChip icon={CalendarDays}>{rangeLabel(w.from, w.to)}</MetaChip>
      {quality ? <MetaChip icon={quality.tone === "warn" ? TriangleAlert : Check}>{quality.tone === "warn" ? "Provisional data" : `${quality.text} data`}</MetaChip> : null}
    </>
  );
}

/** The Command Center (ZID-CPS-WF-02): five read-only views over governed aggregates. It decides nothing, charges nothing and opens no
 * evidence: cases, billing, webhooks and routing stay on their own pages under their own access. */
export function CommandCenter({ view }: { view: ViewSlug }) {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  const [w, setW] = useState<WindowState>(() => defaultWindow(new Date(), tz));
  const zones = useMemo(() => timezoneOptions(w.tz), [w.tz]);
  return (
    <div className="space-y-5">
      <PageHeader
        title={view === "failures" ? "Why they fail" : "Command Center"}
        description={
          view === "failures"
            ? "Where sessions stop, what stopped people, and what to do about it. Figures come from recorded events; nothing here changes a case."
            : "Verification operations, conversion and delivery for this organization. Figures come from recorded events; nothing here changes a case."
        }
        meta={<Chips w={w} />}
      />
      {view === "overview" ? <OverviewHero w={w} /> : null}
      {view === "failures" ? <FailuresHero w={w} /> : null}
      <form aria-label="Time window" className="rounded-2xl border border-border bg-surface p-5 shadow-card" onSubmit={(e) => e.preventDefault()}>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <TextField label="From" type="date" value={w.from} onChange={(v) => setW({ ...w, from: v })} />
          <TextField label="To" type="date" value={w.to} onChange={(v) => setW({ ...w, to: v })} />
          <Select label="Timezone" value={w.tz} options={zones} onChange={(v) => setW({ ...w, tz: v })} description="Days start and end in this timezone." />
          <TextField label="Market" value={w.market} onChange={(v) => setW({ ...w, market: v.toUpperCase().slice(0, 2) })} placeholder="All" description="Two-letter country code." />
        </div>
      </form>
      {view === "overview" ? <OverviewNotice w={w} /> : null}
      {view === "failures" ? <FailuresNotice w={w} /> : null}
      <ViewTabs view={view} />
      {view === "overview" ? <OverviewView w={w} /> : null}
      {view === "failures" ? <FailuresView w={w} /> : null}
      {view === "providers" ? <ProvidersView w={w} /> : null}
      {view === "delivery" ? <DeliveryView w={w} /> : null}
      {view === "reports" ? <ReportsView w={w} /> : null}
    </div>
  );
}
