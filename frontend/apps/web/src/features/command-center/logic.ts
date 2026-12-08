import type { VerifyAnalytics as VA } from "@zoiko/api-client";

/** The nine views kept (those with no data behind them were removed) of the Command Center (ZID-CPS-WF-02 section 06.1). */
export const VIEWS = [
  { slug: "overview", label: "Overview" },
  { slug: "failures", label: "Why they fail" },
  { slug: "conversion", label: "Conversion" },
  { slug: "decisions", label: "Decisions & review" },
  { slug: "providers", label: "Providers" },
  { slug: "delivery", label: "API & webhooks" },
  { slug: "reports", label: "Reports & exports" },
  { slug: "definitions", label: "Definitions & quality" },
  { slug: "access", label: "Access & privacy" },
] as const;

export type ViewSlug = (typeof VIEWS)[number]["slug"];

export function viewOf(slug: string | undefined): ViewSlug {
  return (VIEWS.find((v) => v.slug === slug)?.slug ?? "overview") as ViewSlug;
}

/** A figure as the reader sees it. Withheld is never shown as zero, and no data is never shown as a value (section 06 truthfulness). */
export function shown(value: number | null | undefined, unit: string, suppressed?: boolean): string {
  if (suppressed) return "Withheld";
  if (value === null || value === undefined) return "No data";
  if (unit === "ratio") return `${(value * 100).toFixed(1)}%`;
  if (unit === "seconds") return value >= 120 ? `${(value / 60).toFixed(1)} min` : `${value.toFixed(1)} s`;
  if (unit === "ms") return `${Math.round(value)} ms`;
  return new Intl.NumberFormat().format(value);
}

/** The basis line under every headline figure (Q10): numerator, denominator and definition version. */
export function basis(g: Pick<VA.Governed, "numerator" | "denominator" | "definition_version" | "suppressed" | "unit">): string {
  if (g.suppressed) return `Fewer than the minimum group in this cohort · definition v${g.definition_version}`;
  const parts: string[] = [];
  if (g.unit === "ratio" && g.denominator !== null && g.denominator !== undefined) parts.push(`${g.numerator ?? 0} of ${g.denominator}`);
  else if (g.denominator !== null && g.denominator !== undefined && g.unit !== "count") parts.push(`n = ${g.denominator}`);
  parts.push(`definition v${g.definition_version}`);
  return parts.join(" · ");
}

/** What kind of figure this is (Q11): observed data, provisional (a source is behind), sandbox data, or none at all. Never "live" for sandbox. */
export function label(quality: string, dataLabel: string | undefined): { text: string; tone: "ok" | "warn" | "info" | "neutral" } {
  if (dataLabel === "SANDBOX") return { text: "Sandbox data, not production", tone: "info" };
  if (quality === "OBSERVED") return { text: "Observed", tone: "ok" };
  if (quality === "PROVISIONAL") return { text: "Provisional: a source is behind", tone: "warn" };
  if (quality === "NO_PRICE") return { text: "No approved price", tone: "neutral" };
  return { text: "No data yet", tone: "neutral" };
}

export type WindowState = { from: string; to: string; tz: string; market: string };

export function defaultWindow(now: Date, tz: string): WindowState {
  const day = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
  return { from: day(new Date(now.getTime() - 6 * 86_400_000)), to: day(now), tz, market: "" };
}

export function windowParams(w: WindowState): VA.Window {
  return { from: w.from || undefined, to: w.to || undefined, tz: w.tz, market: w.market || undefined };
}

/** Rows of a breakdown as label + figure, with withheld rows marked rather than dropped (so totals cannot be differenced from what is missing). */
export function rowLabel(r: VA.Row, key: string): string {
  const v = r[key];
  return v === null || v === undefined ? "Unknown" : String(v).replaceAll("_", " ").toLowerCase().replace(/^\w/, (c) => c.toUpperCase());
}

/** A count the reader can trust: withheld is said in words and never shown as zero (section 06 truthfulness). */
export function countText(n: number | null | undefined, suppressed?: boolean): string {
  if (suppressed) return "Withheld";
  if (n === null || n === undefined) return "Withheld";
  return new Intl.NumberFormat().format(n);
}

/** Refusals split by who can fix them: the applicant (photograph, typed details) or the company's own setup. */
export function splitRefusals(rows: VA.FailureRow[]): { applicant: VA.FailureRow[]; integration: VA.FailureRow[] } {
  return { applicant: rows.filter((r) => r.who === "applicant"), integration: rows.filter((r) => r.who === "integration") };
}

/** How long ago, in the words a person uses. */
export function ago(iso: string | null | undefined, now: Date): string {
  if (!iso) return "never";
  const s = Math.max(0, Math.round((now.getTime() - new Date(iso).getTime()) / 1000));
  if (s < 90) return "just now";
  if (s < 5400) return `${Math.round(s / 60)} min ago`;
  if (s < 129_600) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86_400)} days ago`;
}

/** One sentence that says what the page found, so the first thing read is the answer. */
export function failureHeadline(f: Pick<VA.Failures, "sessions" | "refusals" | "min_group">): string {
  const total = f.sessions.total;
  if (total === null) return `Fewer than ${f.min_group} sessions in this window, so the figures are withheld to protect the people in them. Widen the dates.`;
  if (total === 0) return "No sessions were started in this window.";
  const top = f.refusals.find((r) => !r.suppressed && r.count);
  const unfinished = f.sessions.unfinished ?? 0;
  const parts = [`${total} session${total === 1 ? "" : "s"} started`, `${unfinished} not finished`];
  if (top) parts.push(`most common stop: ${top.what.replace(/\.$/, "").toLowerCase()}`);
  return parts.join(" · ");
}

export type Day = VA.Failures["daily"][number];

/** The scale of a chart: gridlines at whole numbers (1, 2 or 5 times a power of ten), no more than six of them, and the top the first gridline at or above the data. */
export function niceScale(n: number): { top: number; step: number } {
  if (n <= 4) return { top: 4, step: 1 };
  for (let p = 1; ; p *= 10) {
    for (const f of [1, 2, 5]) {
      const step = f * p;
      if (Math.ceil(n / step) <= 6) return { top: Math.ceil(n / step) * step, step };
    }
  }
}

/** "4 Dec" from a plain date (no clock, so the reader's timezone cannot move it a day). */
export function dayLabel(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(Date.UTC(y!, (m ?? 1) - 1, d)));
}

/** The totals under the legend. Withheld days add nothing, and the reader is told how many there were. */
export function dayTotals(days: Day[]): { started: number; verified: number; not_verified: number; unfinished: number; withheld: number } {
  const t = { started: 0, verified: 0, not_verified: 0, unfinished: 0, withheld: 0 };
  for (const d of days) {
    if (d.suppressed || d.started === null) {
      t.withheld += 1;
      continue;
    }
    t.started += d.started;
    t.verified += d.verified ?? 0;
    t.not_verified += d.not_verified ?? 0;
    t.unfinished += d.unfinished ?? 0;
  }
  return t;
}
