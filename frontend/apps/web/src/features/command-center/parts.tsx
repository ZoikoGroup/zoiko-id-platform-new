"use client";

import type { VerifyAnalytics as VA } from "@zoiko/api-client";
import { Banner } from "@zoiko/ui";
import { Activity, Check, CircleCheck, ClipboardCheck, Info, Layers, Link2, Lock, TriangleAlert, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

import { basis, label, lagMinutes, rowLabel, shortLabel, shown, sourceName, summary } from "./logic";

const PILL: Record<"ok" | "warn" | "info" | "neutral" | "danger", string> = {
  ok: "border-ok-fg/25 bg-ok-bg text-ok-fg",
  warn: "border-warn-fg/30 bg-warn-bg text-warn-fg",
  info: "border-brand-200 bg-brand-50 text-brand-700",
  neutral: "border-border bg-sunken text-ink-muted",
  danger: "border-danger-fg/25 bg-danger-bg text-danger-fg",
};

/** A small status label. The words carry the meaning; the icon and colour only back them up. */
export function Pill({ tone, icon: Icon, children }: { tone: keyof typeof PILL; icon?: LucideIcon; children: ReactNode }) {
  return (
    <span className={`inline-flex min-h-6 items-center gap-1 rounded-full border px-2.5 text-xs font-medium ${PILL[tone]}`}>
      {Icon ? <Icon aria-hidden className="size-3" /> : null}
      {children}
    </span>
  );
}

/** The icon that backs up a pill's colour: a tick, a warning or an info mark. */
export const TONE_ICON: Record<"ok" | "warn" | "info" | "neutral" | "danger", LucideIcon> = { ok: Check, warn: TriangleAlert, danger: TriangleAlert, info: Info, neutral: Info };

const QUALITY_ICON: Record<"ok" | "warn" | "info" | "neutral", LucideIcon> = { ok: Check, warn: TriangleAlert, info: Info, neutral: Info };
const TILE_ICON: Record<string, LucideIcon> = { M01: Layers, M03: ClipboardCheck, M05: CircleCheck, M12: Link2 };

/** One headline figure with its denominator, definition version and kind (Q10, Q11). Withheld and no-data figures say so in words. */
export function Tile({ g, dataLabel, hint }: { g: VA.Governed; dataLabel?: string; hint?: ReactNode }) {
  const l = shortLabel(g.suppressed ? "OBSERVED" : g.quality, dataLabel);
  const Icon = TILE_ICON[g.metric_id] ?? Activity;
  const warn = l.tone === "warn";
  return (
    <div className={`flex flex-col rounded-2xl border border-border border-t-4 bg-surface p-5 shadow-card ${warn ? "border-t-warn-solid" : "border-t-brand-500"}`}>
      <span aria-hidden className={`flex size-9 items-center justify-center rounded-xl ${warn ? "bg-warn-bg text-warn-fg" : "bg-brand-50 text-brand-600"}`}>
        <Icon className="size-[1.125rem]" />
      </span>
      <p className="mt-4 text-xs font-semibold uppercase tracking-wide text-ink-muted">{g.name}</p>
      {g.suppressed ? (
        <p className="mt-2">
          <Pill tone="neutral" icon={Lock}>Withheld</Pill>
        </p>
      ) : (
        <p className="mt-1 font-display text-3xl font-bold leading-tight tabular text-ink">{shown(g.value, g.unit, g.suppressed)}</p>
      )}
      {g.p95 !== undefined && g.p95 !== null && !g.suppressed ? <p className="text-xs text-ink-muted">p95 {shown(g.p95, g.unit)}</p> : null}
      <p className="mt-1 text-sm text-ink-muted">{basis(g)}</p>
      <p className="mt-3">
        <Pill tone={l.tone} icon={QUALITY_ICON[l.tone]}>{l.text}</Pill>
      </p>
      {hint ? <p className="mt-2 text-xs text-ink-muted">{hint}</p> : null}
    </div>
  );
}

export function Tiles({ children }: { children: ReactNode }) {
  return <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">{children}</div>;
}

export type HeroStat = { key: string; value: string; label: string; icon: LucideIcon; tone: "ok" | "warn" | "brand" };

const HERO_ACCENT: Record<HeroStat["tone"], string> = { ok: "border-l-ok-solid", warn: "border-l-warn-solid", brand: "border-l-brand-500" };

/** The dark banner a reader meets first: whether the figures can be trusted or what to look at, and the numbers behind it. */
export function HeroBanner({ title, body, stats }: { title: string; body: string; stats: HeroStat[] }) {
  return (
    <section aria-label="Summary" className="grid gap-6 overflow-hidden rounded-2xl bg-gradient-to-br from-[#0a1b33] via-[#0c2748] to-[#123764] p-6 text-white shadow-card sm:p-8 lg:grid-cols-[1.15fr_1fr] lg:items-center">
      <div>
        <h2 className="font-display text-xl font-bold leading-snug sm:text-2xl">{title}</h2>
        <p className="mt-3 text-sm leading-relaxed text-white/75">{body}</p>
      </div>
      {stats.length ? (
        <dl className={`grid gap-3 ${stats.length > 2 ? "grid-cols-2 sm:grid-cols-3 lg:grid-cols-2 xl:grid-cols-3" : "grid-cols-2"}`}>
          {stats.map((t) => (
            <div key={t.key} className={`rounded-xl border border-white/10 border-l-4 bg-white/5 px-4 py-3 ${HERO_ACCENT[t.tone]}`}>
              <dd className="font-display text-3xl font-bold leading-tight tabular">{t.value}</dd>
              <dt className="mt-1 flex items-center gap-1.5 text-sm text-white/80">
                <t.icon aria-hidden className="size-3.5" />
                {t.label}
              </dt>
            </div>
          ))}
        </dl>
      ) : null}
    </section>
  );
}

/** The overview's banner. Everything in it comes from the overview response. */
export function Hero({ o }: { o: VA.Overview }) {
  const s = summary(o.quality, o.freshness);
  const sessions = o.tiles.find((t) => t.metric_id === "M01");
  const hooks = o.tiles.find((t) => t.metric_id === "M12");
  const lag = lagMinutes(o.freshness);
  const tone = (g: VA.Governed): HeroStat["tone"] => (g.quality === "PROVISIONAL" ? "warn" : "brand");
  const icon = (g: VA.Governed) => (g.quality === "PROVISIONAL" ? TriangleAlert : Info);
  const stats: HeroStat[] = [];
  if (sessions) stats.push({ key: "sessions", value: shown(sessions.value, sessions.unit, sessions.suppressed), label: sessions.name, icon: icon(sessions), tone: tone(sessions) });
  if (lag !== null) stats.push({ key: "lag", value: new Intl.NumberFormat().format(lag), label: "Minutes since last event", icon: Info, tone: "brand" });
  if (hooks) stats.push({ key: "hooks", value: shown(hooks.value, hooks.unit, hooks.suppressed), label: hooks.name, icon: icon(hooks), tone: tone(hooks) });
  return <HeroBanner title={s.title} body={s.body} stats={stats} />;
}

/** A count that is withheld says so in a pill and is never drawn as zero. */
export function Count({ n, suppressed }: { n: number | null | undefined; suppressed?: boolean }) {
  if (suppressed || n === null || n === undefined) return <Pill tone="neutral" icon={Lock}>Withheld</Pill>;
  return <span className="tabular">{new Intl.NumberFormat().format(n)}</span>;
}

const FIGURE_TONE: Record<"ok" | "warn" | "brand" | "neutral", { top: string; tile: string }> = {
  ok: { top: "border-t-ok-solid", tile: "bg-ok-bg text-ok-fg" },
  warn: { top: "border-t-warn-solid", tile: "bg-warn-bg text-warn-fg" },
  brand: { top: "border-t-brand-500", tile: "bg-brand-50 text-brand-600" },
  neutral: { top: "border-t-border-strong", tile: "bg-sunken text-ink-muted" },
};

/** A plain count with an icon. A withheld count is a "Withheld" pill, never zero. */
export function FigureTile({ icon: Icon, label, value, sub, tone }: { icon: LucideIcon; label: string; value: number | null | undefined; sub?: ReactNode; tone: keyof typeof FIGURE_TONE }) {
  const t = FIGURE_TONE[tone];
  return (
    <div className={`flex flex-col rounded-2xl border border-border border-t-4 bg-surface p-5 shadow-card ${t.top}`}>
      <span aria-hidden className={`flex size-9 items-center justify-center rounded-xl ${t.tile}`}>
        <Icon className="size-[1.125rem]" />
      </span>
      <p className="mt-4 text-xs font-semibold uppercase tracking-wide text-ink-muted">{label}</p>
      <p className="mt-1 font-display text-3xl font-bold leading-tight text-ink">
        <Count n={value} />
      </p>
      {sub ? <p className="mt-1 text-sm text-ink-muted">{sub}</p> : null}
    </div>
  );
}

/** A small chip for the page header (environment, dates, data quality). */
export function MetaChip({ icon: Icon, children }: { icon: LucideIcon; children: ReactNode }) {
  return (
    <span className="inline-flex min-h-8 items-center gap-1.5 rounded-full border border-border bg-surface/80 px-3 text-sm font-medium text-ink">
      <Icon aria-hidden className="size-3.5 text-ink-muted" />
      {children}
    </span>
  );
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
export function Freshness({ quality, sources, scope }: { quality: string; sources: VA.Freshness[]; scope?: VA.Scope }) {
  const stale = sources.some((s) => s.stale);
  const line = (s: VA.Freshness) => `${sourceName(s.source)}: last event ${Math.round(s.lag_seconds / 60)} min ago, ${s.late} late, ${s.rejected} rejected`;
  return (
    <div className="space-y-3">
      {scope ? (
        <p className="text-xs text-ink-muted">
          {scope.from.slice(0, 10)} to {scope.to.slice(0, 10)} ({scope.timezone}) · {scope.environment}
          {scope.market ? ` · ${scope.market}` : ""} · groups under {scope.min_group} withheld · data as of {scope.watermark_utc ? new Date(scope.watermark_utc).toLocaleString() : "no events yet"}
        </p>
      ) : null}
      {stale ? (
        <section aria-label="Data freshness" className="rounded-2xl border border-warn-fg/30 bg-warn-bg p-5 text-sm text-warn-fg">
          <p className="flex items-center gap-2 font-semibold text-ink">
            <span aria-hidden className="size-2.5 rounded-full bg-warn-solid" />
            Provisional: a source is behind
          </p>
          <p className="mt-1">Some sources have not sent events recently; figures that depend on them are provisional, not live.</p>
          <p className="mt-3 font-semibold text-ink">Source freshness</p>
          <ul className="mt-1 list-disc space-y-0.5 ps-5">
            {sources.map((s) => (
              <li key={s.source}>{line(s)}</li>
            ))}
          </ul>
        </section>
      ) : sources.length ? (
        <section aria-label="Data freshness" className="rounded-2xl border border-border bg-sunken p-4 text-sm text-ink-muted">
          <p className="mb-1 flex items-center gap-2 font-semibold text-ink">
            <span aria-hidden className="size-2.5 rounded-full bg-ok-solid" />
            {label(quality, scope?.data_label).text}
          </p>
          <ul className="space-y-0.5">
            {sources.map((s) => (
              <li key={s.source}>{line(s)}</li>
            ))}
          </ul>
        </section>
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
