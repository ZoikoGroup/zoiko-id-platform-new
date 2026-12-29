import type { VerifyAnalytics as VA } from "@zoiko/api-client";

/** The five views kept (those with no data behind them were removed) of the Command Center (ZID-CPS-WF-02 section 06.1). */
export const VIEWS = [
  { slug: "overview", label: "Overview" },
  { slug: "failures", label: "Why they fail" },
  { slug: "providers", label: "Providers" },
  { slug: "delivery", label: "API & webhooks" },
  { slug: "reports", label: "Reports & exports" },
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

/** Every day of the window, oldest first. The API sends only days on which a session started (a withheld day is still sent, marked),
 * so a day it leaves out had none: it is filled with zeros. Without this a chart joins 4 Dec straight to 7 Dec and draws a trend
 * through days on which nothing happened. With no window, the days between the first and last sent are filled. */
export function fillDays(days: Day[], window?: { from?: string; to?: string }): Day[] {
  const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
  const at = (s: string) => Date.parse(`${s}T00:00:00Z`);
  const sorted = [...days].sort((a, b) => a.day.localeCompare(b.day));
  const from = window?.from || sorted[0]?.day;
  const to = window?.to || sorted[sorted.length - 1]?.day;
  if (!from || !to || Number.isNaN(at(from)) || Number.isNaN(at(to)) || at(from) > at(to)) return sorted;
  const byDay = new Map(sorted.map((d) => [d.day, d]));
  const out: Day[] = [];
  for (let t = at(from), n = 0; t <= at(to) && n < 92; t += 86_400_000, n++) {
    const day = iso(t);
    out.push(byDay.get(day) ?? { day, started: 0, verified: 0, not_verified: 0, unfinished: 0 });
  }
  // a day the API sent outside the window is kept rather than dropped
  for (const d of sorted) if (d.day < from || d.day > to) out.push(d);
  return out.sort((a, b) => a.day.localeCompare(b.day));
}

/** Where each value's label goes beside one day's points: level with its point, moved apart so no two overlap, and kept inside the
 * chart. `ys` are the points' heights in chart units (smaller is higher); returns the top edge of each label, in the same order. */
export function placeLabels(ys: number[], { height, top, bottom }: { height: number; top: number; bottom: number }): number[] {
  const order = ys.map((y, i) => ({ i, want: Math.min(Math.max(y - height / 2, top), bottom - height) })).sort((a, b) => a.want - b.want || a.i - b.i);
  const put = order.map((o) => o.want);
  for (let k = 1; k < put.length; k++) put[k] = Math.max(put[k]!, put[k - 1]! + height + 2);
  // pushed past the bottom: slide the stack back up, still in order
  for (let k = put.length - 1; k >= 0; k--) {
    const limit = k === put.length - 1 ? bottom - height : put[k + 1]! - height - 2;
    put[k] = Math.min(put[k]!, limit);
  }
  const out = new Array<number>(ys.length);
  order.forEach((o, k) => (out[o.i] = Math.max(put[k]!, top)));
  return out;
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

/** The short word on a figure's pill ("Provisional", "Observed"), where `label` gives the long sentence. */
export function shortLabel(quality: string, dataLabel: string | undefined): { text: string; tone: "ok" | "warn" | "info" | "neutral" } {
  if (dataLabel === "SANDBOX") return { text: "Sandbox", tone: "info" };
  if (quality === "OBSERVED") return { text: "Observed", tone: "ok" };
  if (quality === "PROVISIONAL") return { text: "Provisional", tone: "warn" };
  if (quality === "NO_PRICE") return { text: "No approved price", tone: "neutral" };
  return { text: "No data yet", tone: "neutral" };
}

/** "webhook_delivery" as "webhook delivery". */
export function sourceName(source: string): string {
  return source.replaceAll("_", " ").toLowerCase();
}

function joinNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** Whole minutes since the most recent event any source sent; null when no source has sent one. */
export function lagMinutes(sources: Pick<VA.Freshness, "lag_seconds">[]): number | null {
  if (!sources.length) return null;
  return Math.round(Math.min(...sources.map((s) => s.lag_seconds)) / 60);
}

export type Summary = { tone: "warn" | "ok" | "neutral"; title: string; body: string };

/** The one sentence the top banner leads with, worked out from the sources' own freshness: a late source makes every figure provisional. */
export function summary(quality: string, sources: VA.Freshness[]): Summary {
  const stale = sources.filter((s) => s.stale);
  if (stale.length) {
    const m = lagMinutes(stale);
    return {
      tone: "warn",
      title: "These figures are provisional: some sources have not reported recently.",
      body: `${joinNames(stale.map((s) => sourceName(s.source)))} last sent an event ${m} minute${m === 1 ? "" : "s"} ago, so figures that depend on them are not live.`,
    };
  }
  if (!sources.length || quality === "NO_DATA") {
    return { tone: "neutral", title: "No events recorded yet in this window.", body: "Figures appear here once your verification and webhook sources send events." };
  }
  const m = lagMinutes(sources);
  return { tone: "ok", title: "These figures are up to date.", body: `Every source reported recently; the latest event arrived ${m} minute${m === 1 ? "" : "s"} ago.` };
}

/** "2–8 Dec 2026" from two plain dates (no clock, so the reader's timezone cannot move a day). */
export function rangeLabel(from: string, to: string): string {
  const p = (s: string) => {
    const [y, m, d] = s.slice(0, 10).split("-").map(Number);
    return { y: y ?? 1970, m: (m ?? 1) - 1, d: d ?? 1 };
  };
  const mon = (x: { y: number; m: number; d: number }) => new Intl.DateTimeFormat("en-GB", { month: "short", timeZone: "UTC" }).format(new Date(Date.UTC(x.y, x.m, x.d)));
  const a = p(from || to);
  const b = p(to || from);
  if ((from || to).slice(0, 10) === (to || from).slice(0, 10)) return `${b.d} ${mon(b)} ${b.y}`;
  if (a.y === b.y && a.m === b.m) return `${a.d}–${b.d} ${mon(b)} ${b.y}`;
  if (a.y === b.y) return `${a.d} ${mon(a)} – ${b.d} ${mon(b)} ${b.y}`;
  return `${a.d} ${mon(a)} ${a.y} – ${b.d} ${mon(b)} ${b.y}`;
}

/** The most frequent refusal that is not withheld: the first thing to fix. */
export function topRefusal(rows: VA.FailureRow[]): VA.FailureRow | undefined {
  return rows.filter((r) => !r.suppressed && (r.count ?? 0) > 0).sort((a, b) => (b.count ?? 0) - (a.count ?? 0))[0];
}

/** What the failures page leads with: how many sessions did not finish, the most common stop, and what to do first. */
export function failureSummary(f: Pick<VA.Failures, "sessions" | "refusals" | "min_group">): Summary {
  const { total, unfinished } = f.sessions;
  if (total === null) return { tone: "neutral", title: `Fewer than ${f.min_group} sessions in this window, so the figures are withheld.`, body: "Withheld to protect the people in them. Widen the dates." };
  if (total === 0) return { tone: "neutral", title: "No sessions were started in this window.", body: "Widen the dates or clear the Market box." };
  const top = topRefusal(f.refusals);
  if ((unfinished ?? 0) > 0) {
    return {
      tone: "warn",
      title: `${unfinished} of ${total} session${total === 1 ? "" : "s"} did not finish.${top ? ` The most common stop: ${top.what.replace(/\.$/, "").toLowerCase()}.` : ""}`,
      body: top ? "Start with the three problems that happened most often, then work down the list." : "Nothing was refused; see where the unfinished sessions stopped below.",
    };
  }
  return { tone: "ok", title: `All ${total} session${total === 1 ? "" : "s"} finished.`, body: "Nothing stopped anyone in this window." };
}

/** Each step's share of the unfinished sessions, in whole percent. Withheld steps have no share; the total is the unfinished count, or what can be seen when that is withheld. */
export function stageShares(stages: VA.Failures["stages"], unfinished: number | null): (number | null)[] {
  const seen = stages.reduce((n, s) => n + (s.suppressed || s.count === null ? 0 : s.count), 0);
  const total = unfinished ?? seen;
  return stages.map((s) => (s.suppressed || s.count === null || !total ? null : Math.round((s.count / total) * 100)));
}

const FALLBACK_ZONES = [
  "UTC", "Africa/Cairo", "Africa/Johannesburg", "Africa/Lagos", "America/Chicago", "America/Denver", "America/Los_Angeles", "America/Mexico_City",
  "America/New_York", "America/Sao_Paulo", "America/Toronto", "Asia/Bangkok", "Asia/Calcutta", "Asia/Dhaka", "Asia/Dubai", "Asia/Hong_Kong",
  "Asia/Jakarta", "Asia/Karachi", "Asia/Kolkata", "Asia/Manila", "Asia/Seoul", "Asia/Shanghai", "Asia/Singapore", "Asia/Tokyo",
  "Australia/Sydney", "Europe/Amsterdam", "Europe/Berlin", "Europe/Dublin", "Europe/London", "Europe/Madrid", "Europe/Paris", "Pacific/Auckland",
];

/** The timezones a person can pick for the window: the browser's own list (or a short fallback), UTC, and the one already in use so it never disappears from the list. */
export function timezoneOptions(current: string): { id: string; label: string }[] {
  const supported = (Intl as unknown as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf?.("timeZone") ?? [];
  const ids = new Set<string>(["UTC", ...(supported.length ? supported : FALLBACK_ZONES)]);
  if (current) ids.add(current);
  return [...ids].sort((a, b) => (a === "UTC" ? -1 : b === "UTC" ? 1 : a.localeCompare(b))).map((id) => ({ id, label: id.replace(/_/g, " ") }));
}

/** Why a scheduled report cannot be created yet, in words; null when it can. `today` is a YYYY-MM-DD date. */
export function scheduleProblem(f: { purpose: string; recipients: string; until: string }, today: string): string | null {
  const ids = f.recipients.split(/[\s,]+/).filter(Boolean);
  if (f.purpose.trim().length < 3) return "Say why the report is needed (at least 3 characters).";
  if (ids.length === 0) return "Add at least one recipient: the member principal id, separated by commas.";
  if (ids.length > 20) return "A schedule can have at most 20 recipients.";
  if (!ids.every((i) => i.length === 36)) return "Each recipient must be a full member principal id (36 characters).";
  if (!f.until) return "Choose the date the schedule ends.";
  if (f.until <= today) return "The end date must be after today.";
  const limit = new Date(`${today}T00:00:00Z`);
  limit.setUTCFullYear(limit.getUTCFullYear() + 1);
  if (f.until > limit.toISOString().slice(0, 10)) return "The end date can be at most a year from today.";
  return null;
}
