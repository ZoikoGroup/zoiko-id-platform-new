"use client";

import type { VerifyAnalytics as VA } from "@zoiko/api-client";
import { Badge, Banner } from "@zoiko/ui";
import type { ReactNode } from "react";

import { basis, label, rowLabel, shown } from "./logic";

/** One headline figure with its denominator, definition version and kind (Q10, Q11). Withheld and no-data figures say so in words. */
export function Tile({ g, dataLabel, hint }: { g: VA.Governed; dataLabel?: string; hint?: ReactNode }) {
  const l = label(g.suppressed ? "OBSERVED" : g.quality, dataLabel);
  return (
    <div className={`rounded-xl border border-border border-t-4 bg-surface p-4 shadow-sm ${l.tone === "warn" ? "border-t-warn-fg" : "border-t-brand-500"}`}>
      <p className="text-sm font-medium text-ink-muted">{g.name}</p>
      <p className="mt-1 text-2xl font-semibold tabular text-ink">{shown(g.value, g.unit, g.suppressed)}</p>
      {g.p95 !== undefined && g.p95 !== null && !g.suppressed ? <p className="text-xs text-ink-muted">p95 {shown(g.p95, g.unit)}</p> : null}
      <p className="mt-1 text-xs text-ink-muted">{basis(g)}</p>
      <p className="mt-2">
        <Badge tone={l.tone} size="xs">
          {l.text}
        </Badge>
      </p>
      {hint ? <p className="mt-2 text-xs text-ink-muted">{hint}</p> : null}
    </div>
  );
}

export function Tiles({ children }: { children: ReactNode }) {
  return <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">{children}</div>;
}

/** A breakdown as a table whose rows carry their own text value; the bar is decoration only, so nothing depends on colour or on seeing it
 * (Q41, Q42). Withheld rows stay listed as withheld. */
export function Figures({
  caption,
  rows,
  labelKey,
  labelTitle,
  valueKey = "value",
  unit = "ratio",
  countKey,
}: {
  caption: string;
  rows: VA.Row[];
  labelKey: string;
  labelTitle: string;
  valueKey?: string;
  unit?: string;
  countKey?: string;
}) {
  if (!rows.length) return <p className="text-sm text-ink-muted">{caption}: no recorded events in this window. Widen the dates or clear the Market box.</p>;
  const max = Math.max(1, ...rows.map((r) => (typeof r[valueKey] === "number" ? (r[valueKey] as number) : 0)));
  return (
    <table className="w-full text-sm">
      <caption className="mb-2 text-left font-medium text-ink">{caption}</caption>
      <thead>
        <tr className="text-left text-ink-muted">
          <th scope="col" className="py-1 pr-3 font-medium">{labelTitle}</th>
          <th scope="col" className="py-1 pr-3 font-medium">Value</th>
          {countKey ? <th scope="col" className="py-1 pr-3 font-medium">Count</th> : null}
          <th scope="col" className="w-1/3 py-1 font-medium"><span className="sr-only">Bar</span></th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => {
          const v = typeof r[valueKey] === "number" ? (r[valueKey] as number) : null;
          return (
            <tr key={`${String(r[labelKey])}-${i}`} className="border-t border-border">
              <th scope="row" className="py-1.5 pr-3 text-left font-normal">{rowLabel(r, labelKey)}</th>
              <td className="py-1.5 pr-3 tabular">{shown(v, unit, r.suppressed === true)}</td>
              {countKey ? <td className="py-1.5 pr-3 tabular">{r.suppressed ? "Withheld" : String(r[countKey] ?? "-")}</td> : null}
              <td className="py-1.5" aria-hidden="true">
                {v !== null && !r.suppressed ? <div className="h-2 rounded bg-brand-500" style={{ width: `${Math.max(2, (v / (unit === "ratio" ? 1 : max)) * 100)}%` }} /> : null}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/** Where the figures come from and how fresh they are (07.01 item 04, M16). A source past the policy makes every figure provisional. */
export type HeroTile = { value: string; label: string; tone: "warn" | "info" | "ok" | "neutral" };

/** The dark summary banner at the top of a page: one sentence and up to four headline figures. */
export function Hero({ title, text, tiles }: { title: string; text?: ReactNode; tiles?: HeroTile[] }) {
  const edge = { warn: "border-l-amber-400", info: "border-l-sky-400", ok: "border-l-emerald-400", neutral: "border-l-slate-400" };
  return (
    <section aria-label="Summary" className="grid gap-5 rounded-2xl bg-gradient-to-br from-slate-950 via-slate-900 to-sky-950 p-5 text-white shadow-md sm:p-6 lg:grid-cols-[1fr_auto] lg:items-center">
      <div className="min-w-0">
        <p className="max-w-xl text-base font-semibold">{title}</p>
        {text ? <p className="mt-2 max-w-xl text-sm text-white/70">{text}</p> : null}
      </div>
      {tiles?.length ? (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:w-[28rem]">
          {tiles.map((t) => (
            <li key={t.label} className={`rounded-xl border border-white/10 border-l-4 bg-white/5 p-3 ${edge[t.tone]}`}>
              <p className="text-base font-semibold tabular">{t.value}</p>
              <p className="text-xs text-white/70">{t.label}</p>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

export function Freshness({ quality, sources, scope, tiles, hero = true }: { quality: string; sources: VA.Freshness[]; scope?: VA.Scope; tiles?: HeroTile[]; hero?: boolean }) {
  const l = label(quality, scope?.data_label);
  const stale = sources.some((s) => s.stale);
  const lag = sources.length ? Math.max(...sources.map((s) => Math.round(s.lag_seconds / 60))) : 0;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 text-xs text-ink-muted">
        <Badge tone={l.tone} size="xs">{l.text}</Badge>
        {scope ? (
          <span>
            {scope.from.slice(0, 10)} to {scope.to.slice(0, 10)} ({scope.timezone}) · {scope.environment}
            {scope.market ? ` · ${scope.market}` : ""} · groups under {scope.min_group} withheld · data as of {scope.watermark_utc ? new Date(scope.watermark_utc).toLocaleString() : "no events yet"}
          </span>
        ) : null}
      </div>
      {stale && hero ? (
        <Hero title="These figures are provisional: some sources have not reported recently." text={`Verification and webhook sources last sent an event ${lag} minutes ago, so figures that depend on them are not live.`} tiles={tiles ? [...tiles, { value: String(lag), label: "Minutes since last event", tone: "info" }] : undefined} />
      ) : null}
      {stale ? (
        <section aria-label="Data freshness" className="rounded-xl border border-warn-fg/30 bg-warn-bg p-4 text-sm text-warn-fg">
          <p className="font-medium">Provisional: a source is behind</p>
          <p className="mt-0.5">Some sources have not sent events recently; figures that depend on them are provisional, not live.</p>
          <p className="mt-2 text-xs">{sources.map((s) => `${s.source}: last event ${Math.round(s.lag_seconds / 60)} min ago, ${s.late} late, ${s.rejected} rejected`).join(" · ")}</p>
        </section>
      ) : sources.length ? (
        <section aria-label="Data freshness" className="rounded-xl border border-border bg-sunken p-3 text-sm text-ink-muted">{sources.map((s) => `${s.source}: last event ${Math.round(s.lag_seconds / 60)} min ago, ${s.late} late, ${s.rejected} rejected`).join(" · ")}</section>
      ) : null}
    </div>
  );
}

/** A refusal for lack of access (403), as opposed to any other failure. */
export function denied(error: unknown): boolean {
  return (error as { status?: number } | null)?.status === 403;
}

export function Withheld({ error }: { error: unknown }) {
  if (!denied(error)) return null;
  const code = (error as { code?: string } | null)?.code;
  return (
    <Banner tone="info" title="Withheld for your access">
      {code === "ANALYTICS_PERMISSION_REQUIRED"
        ? "This view needs an analytics access bundle from an Owner."
        : "Your account cannot do this here."}
    </Banner>
  );
}
