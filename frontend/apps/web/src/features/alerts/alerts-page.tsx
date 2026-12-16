"use client";

import type { AlertSeverity, AlertState, AlertSummary, PlatformAlert } from "@zoiko/api-client";
import { Badge, Button, DataTable, EmptyState, Select, StatusBadge, cn, type Column } from "@zoiko/ui";
import { BellRing, EyeOff, Inbox, ShieldAlert, TriangleAlert, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { useState, type ReactNode } from "react";

import { PageHero } from "@/components/page-hero";
import { ServiceNotices } from "@/components/service-notices";
import { ApiErrorView, QueryView, useCellMutation, useCellQuery } from "@/lib/cell";

import { ageOf, ALERT_SUMMARY_KEY, ALERTS_KEY } from "./shared";

const SEVERITY_TONE: Record<AlertSeverity, "danger" | "warn" | "info" | "neutral"> = {
  CRITICAL: "danger",
  HIGH: "warn",
  MEDIUM: "info",
  INFO: "neutral",
};

const SEVERITY_ORDER: AlertSeverity[] = ["CRITICAL", "HIGH", "MEDIUM", "INFO"];
const SEVERITY_LABEL: Record<AlertSeverity, string> = { CRITICAL: "Critical", HIGH: "High", MEDIUM: "Medium", INFO: "Info" };
const SEVERITY_BAR: Record<AlertSeverity, string> = { CRITICAL: "bg-danger-solid", HIGH: "bg-warn-solid", MEDIUM: "bg-info-solid", INFO: "bg-ink-subtle" };

const SEVERITIES = [
  { id: "", label: "All severities" },
  { id: "CRITICAL", label: "Critical" },
  { id: "HIGH", label: "High" },
  { id: "MEDIUM", label: "Medium" },
  { id: "INFO", label: "Info" },
];

const STATES = [
  { id: "", label: "Open and acknowledged" },
  { id: "OPEN", label: "Open (not yet seen)" },
  { id: "ACKNOWLEDGED", label: "Acknowledged" },
  { id: "RESOLVED", label: "Resolved" },
];

/** What the platform enforces about alerts, in the words this page already used. */
const RULES: { title: string; body: string }[] = [
  { title: "Most severe first", body: "Critical, then high, medium and info." },
  { title: "Acknowledge", body: "Says you have seen it. The alert stays open." },
  { title: "Resolve", body: "Closes the alert. Only resolving does." },
  { title: "Mandatory alerts", body: "Critical and high alerts cannot be muted." },
];

const TILE = { brand: "bg-brand-50 text-brand-600", danger: "bg-danger-bg text-danger-fg", warn: "bg-warn-bg text-warn-fg", ok: "bg-ok-bg text-ok-fg" };

function Stat({ icon: Icon, label, value, tone }: { icon: LucideIcon; label: string; value: ReactNode; tone: keyof typeof TILE }) {
  return (
    <li className="flex flex-col items-start gap-2 rounded-xl border border-border bg-surface p-3 shadow-card sm:flex-row sm:items-center sm:gap-3 sm:p-4">
      <span className={cn("flex size-9 shrink-0 items-center justify-center rounded-xl sm:size-10", TILE[tone])}>
        <Icon aria-hidden className="size-5" />
      </span>
      <span className="min-w-0">
        <span className="block text-xs leading-tight text-ink-muted sm:text-sm">{label}</span>
        <span className="tabular block font-display text-xl font-bold leading-tight text-ink sm:text-2xl">{value}</span>
      </span>
    </li>
  );
}

/** The four numbers across the top, from the server's own summary. A value still loading shows a dash, never a guess. */
function SummaryCards({ s }: { s: AlertSummary | undefined }) {
  const v = (n: number | undefined) => (n === undefined ? <span aria-label="Loading">—</span> : n);
  return (
    <ul className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4" aria-label="Alert summary">
      <Stat icon={Inbox} label="Open" value={v(s?.open)} tone="brand" />
      <Stat icon={EyeOff} label="Not yet acknowledged" value={v(s?.unacknowledged)} tone={s && s.unacknowledged > 0 ? "warn" : "ok"} />
      <Stat icon={ShieldAlert} label="Critical" value={v(s?.by_severity.CRITICAL)} tone={s && s.by_severity.CRITICAL > 0 ? "danger" : "ok"} />
      <Stat icon={TriangleAlert} label="High" value={v(s?.by_severity.HIGH)} tone={s && s.by_severity.HIGH > 0 ? "warn" : "ok"} />
    </ul>
  );
}

function BySeverity({ s }: { s: AlertSummary | undefined }) {
  const total = s ? SEVERITY_ORDER.reduce((n, k) => n + s.by_severity[k], 0) : 0;
  return (
    <section className="rounded-xl border border-border bg-surface p-4 shadow-card sm:p-5">
      <h2 className="font-display text-base font-semibold text-ink">Open alerts by severity</h2>
      {!s ? (
        <p className="mt-3 text-sm text-ink-muted">Loading…</p>
      ) : total === 0 ? (
        <p className="mt-3 text-sm text-ink-muted">Nothing open.</p>
      ) : (
        <ul className="mt-3 space-y-3">
          {SEVERITY_ORDER.map((k) => (
            <li key={k}>
              <div className="flex items-center justify-between text-sm">
                <span className="text-ink">{SEVERITY_LABEL[k]}</span>
                <span className="tabular font-semibold text-ink">{s.by_severity[k]}</span>
              </div>
              <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-sunken" aria-hidden>
                <div className={cn("h-full rounded-full", SEVERITY_BAR[k])} style={{ width: `${(s.by_severity[k] / total) * 100}%` }} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function HowItWorks() {
  return (
    <section className="rounded-xl border border-border bg-surface p-4 shadow-card sm:p-5">
      <h2 className="font-display text-base font-semibold text-ink">How alerts work</h2>
      <ol className="mt-3 space-y-3">
        {RULES.map((r, i) => (
          <li key={r.title} className="flex gap-3">
            <span className="tabular w-6 shrink-0 pt-0.5 text-sm font-bold text-brand-600">{String(i + 1).padStart(2, "0")}</span>
            <span className="min-w-0">
              <span className="block text-sm font-semibold text-ink">{r.title}</span>
              <span className="block text-xs text-ink-muted sm:text-sm">{r.body}</span>
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}

export function AlertsPage() {
  const [severity, setSeverity] = useState("");
  const [state, setState] = useState("");
  const alerts = useCellQuery([...ALERTS_KEY, state, severity], (api) =>
    api.alerts.list({
      state: (state || undefined) as AlertState | undefined,
      severity: (severity || undefined) as AlertSeverity | undefined,
    }),
  );
  const summary = useCellQuery(ALERT_SUMMARY_KEY, (api) => api.alerts.summary());

  const ack = useCellMutation((api, id: string) => api.alerts.acknowledge(id), {
    invalidate: [ALERTS_KEY],
    success: "Alert acknowledged. It stays open until it is resolved.",
  });
  const resolve = useCellMutation((api, id: string) => api.alerts.resolve(id), {
    invalidate: [ALERTS_KEY],
    success: "Alert resolved",
  });

  /** The buttons for one alert; only the one being acted on shows as busy. */
  const actionsFor = (a: PlatformAlert) => (
    <span className="inline-flex flex-wrap items-center gap-2">
      {a.href ? (
        <Link href={a.href} className="inline-flex min-h-9 items-center rounded-md px-2 text-sm font-medium text-brand-600 hover:underline">
          Open
        </Link>
      ) : null}
      {a.state === "OPEN" ? (
        <Button size="sm" variant="secondary" className="min-h-9" pending={ack.isPending && ack.variables === a.alert_id} onPress={() => ack.mutate(a.alert_id)}>
          Acknowledge
        </Button>
      ) : null}
      {a.state !== "RESOLVED" ? (
        <Button size="sm" className="min-h-9" pending={resolve.isPending && resolve.variables === a.alert_id} onPress={() => resolve.mutate(a.alert_id)}>
          Resolve
        </Button>
      ) : null}
    </span>
  );

  const handled = (a: PlatformAlert) =>
    a.resolved_at ? `Resolved ${new Date(a.resolved_at).toLocaleString()}` : a.acknowledged_at ? `Acknowledged ${new Date(a.acknowledged_at).toLocaleString()}` : null;

  const columns: Column<PlatformAlert>[] = [
    {
      key: "severity",
      header: "Severity",
      pinned: true,
      render: (a) => <Badge tone={SEVERITY_TONE[a.severity]}>{a.severity}</Badge>,
      sortValue: (a) => SEVERITY_ORDER.indexOf(a.severity),
    },
    {
      key: "title",
      header: "Alert",
      render: (a) => (
        <span className="inline-flex max-w-96 flex-col gap-0.5">
          <span className="font-medium">
            {a.title}
            {a.is_task ? (
              <Badge size="xs" tone="brand" className="ml-2">
                Task
              </Badge>
            ) : null}
          </span>
          <span className="text-xs text-ink-muted">{a.recommended_action}</span>
          <span className="font-mono text-2xs text-ink-subtle">{a.object_ref}</span>
        </span>
      ),
    },
    { key: "state", header: "State", render: (a) => <StatusBadge state={a.state} kind="Alert state" />, sortValue: (a) => a.state },
    {
      key: "seen",
      header: "Last seen",
      render: (a) => (
        <span className="inline-flex flex-col text-xs">
          <span>{ageOf(a.last_seen_at)}</span>
          {a.occurrences > 1 ? <span className="text-ink-subtle">{a.occurrences} occurrences</span> : null}
        </span>
      ),
      sortValue: (a) => a.last_seen_at,
    },
    { key: "handled", header: "Handled by", defaultHidden: true, render: (a) => handled(a) ?? "—" },
    { key: "actions", header: "Actions", align: "end", render: actionsFor },
  ];

  const empty = (
    <EmptyState icon={BellRing} title="Nothing needs your attention">
      Alerts appear here when the platform detects a revoked authority, a failing integration, an expiring credential or similar.
    </EmptyState>
  );

  return (
    <div className="space-y-4">
      <PageHero
        icon={BellRing}
        title="Alerts & Tasks"
        description="Things that need attention, most severe first. Acknowledging says you have seen an alert; only resolving closes it."
      />

      <ServiceNotices />

      {summary.isError ? <ApiErrorView error={summary.error} title="The alert summary could not be read" onRetry={() => void summary.refetch()} /> : <SummaryCards s={summary.data} />}
      {summary.data ? (
        <p className="sr-only" role="status">
          {summary.data.open} open, {summary.data.unacknowledged} not yet acknowledged, {summary.data.by_severity.CRITICAL} critical, {summary.data.by_severity.HIGH} high
        </p>
      ) : null}

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_20rem]">
        <section className="min-w-0 overflow-hidden rounded-xl border border-border bg-surface shadow-card">
          <header className="flex flex-wrap items-end justify-between gap-3 border-b border-border px-4 py-3 sm:px-5">
            <div className="min-w-0">
              <h2 className="font-display text-base font-semibold text-ink sm:text-lg">Inbox</h2>
              <p className="text-xs text-ink-muted sm:text-sm">{alerts.data ? `${alerts.data.items.length} shown` : "Loading…"}</p>
            </div>
            <div className="grid w-full grid-cols-1 gap-3 sm:w-auto sm:grid-cols-2">
              <Select label="Severity" options={SEVERITIES} value={severity} onChange={setSeverity} className="w-full sm:w-52" />
              <Select label="State" options={STATES} value={state} onChange={setState} className="w-full sm:w-52" />
            </div>
          </header>
          {ack.error ? <div className="p-4"><ApiErrorView error={ack.error} /></div> : null}
          {resolve.error ? <div className="p-4"><ApiErrorView error={resolve.error} /></div> : null}
          <QueryView query={alerts}>
            {(data) =>
              data.items.length === 0 ? (
                empty
              ) : (
                <>
                  {/* Phones: one card per alert, with the same facts and buttons as the table. */}
                  <ul className="divide-y divide-border md:hidden" aria-label="Alerts and tasks">
                    {data.items.map((a) => (
                      <li key={a.alert_id} className="space-y-2 px-4 py-4">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge tone={SEVERITY_TONE[a.severity]}>{a.severity}</Badge>
                          {a.is_task ? (
                            <Badge size="xs" tone="brand">
                              Task
                            </Badge>
                          ) : null}
                          <StatusBadge state={a.state} kind="Alert state" />
                        </div>
                        <p className="text-sm font-semibold text-ink">{a.title}</p>
                        <p className="text-xs text-ink-muted">{a.recommended_action}</p>
                        <p className="break-all font-mono text-2xs text-ink-subtle">{a.object_ref}</p>
                        <p className="text-xs text-ink-muted">
                          Last seen {ageOf(a.last_seen_at)}
                          {a.occurrences > 1 ? ` · ${a.occurrences} occurrences` : ""}
                          {handled(a) ? ` · ${handled(a)}` : ""}
                        </p>
                        <div className="pt-1">{actionsFor(a)}</div>
                      </li>
                    ))}
                  </ul>
                  <div className="hidden md:block">
                    <DataTable caption="Alerts and tasks" columns={columns} rows={data.items} rowKey={(a) => a.alert_id} empty={empty} />
                  </div>
                </>
              )
            }
          </QueryView>
        </section>

        <aside className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-1 xl:content-start">
          <BySeverity s={summary.data} />
          <HowItWorks />
        </aside>
      </div>
    </div>
  );
}
