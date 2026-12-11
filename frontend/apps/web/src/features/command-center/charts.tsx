"use client";

import { Check, Info, TriangleAlert, type LucideIcon } from "lucide-react";
import { useId, useState } from "react";

import { dayLabel, dayTotals, fillDays, niceScale, placeLabels, type Day } from "./logic";

/** The three states a session can end a day in. Colour is the app's own status colours, and never the only signal: every segment is named in the legend, in the hover card and in the table view. */
const SERIES: readonly { key: "verified" | "not_verified" | "unfinished"; label: string; fill: string; icon: LucideIcon; card: string; chip: string }[] = [
  { key: "verified", label: "Verified", fill: "var(--color-ok-solid)", icon: Check, card: "border-ok-fg/20 bg-ok-bg", chip: "bg-ok-solid" },
  { key: "not_verified", label: "Not verified", fill: "var(--color-danger-solid)", icon: TriangleAlert, card: "border-danger-fg/20 bg-danger-bg", chip: "bg-danger-solid" },
  { key: "unfinished", label: "Not finished", fill: "var(--color-brand-500)", icon: Info, card: "border-border bg-sunken", chip: "bg-ink-muted" },
];

const W = 640;
const H = 220;
const PAD = { top: 12, right: 8, bottom: 28, left: 34 };

/** A smooth monotone curve through the points, so a line never dips below or overshoots the values it joins. */
function curve(p: [number, number][]): string {
  const n = p.length;
  if (n < 2) return p.length ? `M${p[0]![0]},${p[0]![1]}` : "";
  const dx: number[] = [];
  const m: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    dx.push(p[i + 1]![0] - p[i]![0]);
    m.push((p[i + 1]![1] - p[i]![1]) / dx[i]!);
  }
  const t: number[] = [m[0]!];
  for (let i = 1; i < n - 1; i++) t.push(m[i - 1]! * m[i]! <= 0 ? 0 : (m[i - 1]! + m[i]!) / 2);
  t.push(m[n - 2]!);
  let d = `M${p[0]![0]},${p[0]![1]}`;
  for (let i = 0; i < n - 1; i++) {
    const h = dx[i]! / 3;
    d += ` C${p[i]![0] + h},${p[i]![1] + t[i]! * h} ${p[i + 1]![0] - h},${p[i + 1]![1] - t[i + 1]! * h} ${p[i + 1]![0]},${p[i + 1]![1]}`;
  }
  return d;
}

/** Sessions per day by how they ended: one curve per outcome, each drawn at its own count, so the number on a point is the number on
 * the axis beside it (curves stacked on each other put "11" at 14). Every day of the window is drawn, a day with no sessions at zero,
 * so no trend is drawn through days on which nothing happened. A day with too few sessions to show safely is drawn as a dashed, empty
 * column and says "withheld". */
export function DailyChart({ days: sent, caption, summary = true, range }: { days: Day[]; caption: string; summary?: boolean; range?: { from?: string; to?: string } }) {
  const [at, setAt] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  const id = useId();
  const days = fillDays(sent, range);
  if (!sent.length) return <p className="text-sm text-ink-muted">{caption}: no sessions were started in this window.</p>;

  const value = (d: Day, key: (typeof SERIES)[number]["key"]) => (d.suppressed || d.started === null ? 0 : (d[key] ?? 0));
  const shownMax = Math.max(0, ...days.flatMap((d) => SERIES.map((s) => value(d, s.key))));
  const { top, step } = niceScale(shownMax);
  const innerW = W - PAD.left - PAD.right;
  const innerH = H - PAD.top - PAD.bottom;
  const slot = innerW / days.length;
  const inset = Math.min(slot / 2, 48);
  const xs = days.map((_, i) => (days.length === 1 ? PAD.left + innerW / 2 : PAD.left + inset + ((innerW - inset * 2) * i) / (days.length - 1)));
  const pts = xs;
  const y = (v: number) => PAD.top + innerH - (v / top) * innerH;
  const ticks = Array.from({ length: top / step + 1 }, (_, i) => i * step);
  const every = Math.ceil(days.length / 10); // at most about ten day labels
  const totals = dayTotals(days);
  // the outcome with the most sessions is drawn first, at the back, so a smaller one is never hidden behind it
  const drawOrder = SERIES.map((s, k) => ({ s, k })).sort((a, b) => totals[b.s.key] - totals[a.s.key]);
  const hover = at === null ? null : days[at];

  return (
    <figure className="space-y-3" aria-labelledby={`${id}-cap`}>
      <figcaption id={`${id}-cap`} className="sr-only">{caption}</figcaption>
      {summary ? <ul className="grid gap-3 sm:grid-cols-3" aria-label="Totals">
        {SERIES.map((s) => (
          <li key={s.key} className={`flex items-center gap-4 rounded-2xl border p-4 ${s.card}`}>
            <span aria-hidden="true" className={`flex size-11 shrink-0 items-center justify-center rounded-full text-white ${s.chip}`}>
              <s.icon className="size-5" />
            </span>
            <span>
              <span className="block text-sm font-semibold text-ink">{s.label}</span>
              <span className="block font-display text-2xl font-bold leading-tight tabular text-ink">{new Intl.NumberFormat().format(totals[s.key])}</span>
              <span className="block text-xs text-ink-muted">{totals.started ? Math.round((totals[s.key] / totals.started) * 100) : 0}% of {totals.started} started</span>
            </span>
          </li>
        ))}
      </ul> : null}
      <div className="relative">
        <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label={`${caption}. ${totals.started} sessions started: ${totals.verified} verified, ${totals.not_verified} not verified, ${totals.unfinished} not finished.`}>
          <defs>
            {SERIES.map((s) => (
              <linearGradient key={s.key} id={`${id}-${s.key}`} x1="0" x2="0" y1="0" y2="1">
                <stop offset="0%" stopColor={s.fill} stopOpacity={0.65} />
                <stop offset="100%" stopColor={s.fill} stopOpacity={0.18} />
              </linearGradient>
            ))}
          </defs>
          {ticks.map((t) => (
            <g key={t}>
              <line x1={PAD.left} x2={W - PAD.right} y1={y(t)} y2={y(t)} stroke="var(--color-border)" strokeWidth={1} strokeDasharray="4 4" />
              <text x={PAD.left - 8} y={y(t)} textAnchor="end" dominantBaseline="middle" fontSize={11} fill="var(--color-ink-subtle)" className="tabular">
                {t}
              </text>
            </g>
          ))}
          {days.length > 1
            ? drawOrder.map(({ s }) => {
                const line = curve(pts.map((p, i) => [p, y(value(days[i]!, s.key))] as [number, number]));
                return (
                  <g key={s.key}>
                    <path d={`${line} L${xs[xs.length - 1]},${y(0)} L${xs[0]},${y(0)} Z`} fill={`url(#${id}-${s.key})`} />
                    <path d={line} fill="none" stroke={s.fill} strokeWidth={2.5} strokeLinecap="round" />
                  </g>
                );
              })
            : null}
          {/* a day with too few sessions to show safely: a dashed marker, never a value */}
          {days.map((d, i) =>
            d.suppressed || d.started === null ? (
              <line key={d.day} x1={xs[i]} x2={xs[i]} y1={y(top * 0.05)} y2={y(0)} stroke="var(--color-border-strong)" strokeWidth={2} strokeDasharray="4 3" />
            ) : null,
          )}
          {days.map((d, i) => {
            const hidden = d.suppressed || d.started === null;
            const cx = xs[i]!;
            const show = !hidden ? SERIES.map((s) => ({ s, v: value(d, s.key) })).filter((m) => m.v > 0) : [];
            const at = placeLabels(show.map((m) => y(m.v)), { height: 22, top: 0, bottom: y(0) + 6 });
            // labels sit beside the points, never on them: to the right, or to the left on the last day where the right edge is near
            const left = i === days.length - 1 && days.length > 1;
            const lx = left ? cx - 12 - 28 : cx + 12;
            return (
              <g key={d.day}>
                {show.map(({ s, v }) => (
                  <circle key={s.key} cx={cx} cy={y(v)} r={5} fill="var(--color-surface)" stroke={s.fill} strokeWidth={3} />
                ))}
                {show.map(({ s, v }, j) => (
                  <g key={s.key}>
                    <rect x={lx} y={at[j]!} width={28} height={22} rx={7} fill={s.fill} />
                    <text x={lx + 14} y={at[j]! + 11} textAnchor="middle" dominantBaseline="middle" fontSize={11} fontWeight={600} fill="#fff" className="tabular">{v}</text>
                  </g>
                ))}
                {i % every === 0 ? (
                  <text x={cx} y={H - 8} textAnchor="middle" fontSize={11} fill="var(--color-ink-muted)">
                    {dayLabel(d.day)}
                  </text>
                ) : null}
                {/* a hit target taller and wider than the point, reachable by mouse, touch and keyboard */}
                <rect
                  x={cx - slot / 2}
                  y={PAD.top}
                  width={slot}
                  height={innerH}
                  fill="transparent"
                  tabIndex={0}
                  role="img"
                  aria-label={hidden ? `${dayLabel(d.day)}: withheld, too few sessions to show` : `${dayLabel(d.day)}: ${d.started} started, ${d.verified} verified, ${d.not_verified} not verified, ${d.unfinished} not finished`}
                  onMouseEnter={() => setAt(i)}
                  onMouseLeave={() => setAt(null)}
                  onFocus={() => setAt(i)}
                  onBlur={() => setAt(null)}
                />
              </g>
            );
          })}
          <line x1={PAD.left} x2={W - PAD.right} y1={y(0)} y2={y(0)} stroke="var(--color-ink)" strokeWidth={1.5} />
        </svg>
        {hover ? (
          <div
            className="pointer-events-none absolute top-2 z-10 min-w-40 rounded-md border border-border bg-raised p-2 text-xs shadow-md"
            style={{ left: `${Math.min(70, Math.max(0, ((xs[at ?? 0]! - 40) / W) * 100))}%` }}
            role="status"
          >
            <p className="font-medium text-ink">{dayLabel(hover.day)}</p>
            {hover.suppressed || hover.started === null ? (
              <p className="text-ink-muted">Withheld: too few sessions to show without identifying anyone.</p>
            ) : (
              <>
                <p className="text-ink-muted">{hover.started} started</p>
                {SERIES.map((s) => (
                  <p key={s.key} className="flex items-center gap-1.5 text-ink">
                    <span aria-hidden="true" className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: s.fill }} />
                    {s.label}: <span className="tabular">{hover[s.key] ?? 0}</span>
                  </p>
                ))}
              </>
            )}
          </div>
        ) : null}
      </div>
      {totals.withheld ? <p className="text-xs text-ink-muted">{totals.withheld} day{totals.withheld === 1 ? " is" : "s are"} withheld because too few sessions started to show safely.</p> : null}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button type="button" className="inline-flex min-h-9 items-center rounded-lg border border-border bg-surface px-3 text-sm font-medium text-ink hover:bg-hover focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:outline-none" onClick={() => setTable(!table)} aria-expanded={table}>
          {table ? "Hide the table" : "Show as a table"}
        </button>
        <ul className="flex flex-wrap items-center gap-4 text-sm font-medium text-ink" aria-label="Legend">
          {SERIES.map((s) => (
            <li key={s.key} className="flex items-center gap-2">
              <span aria-hidden="true" className="inline-block size-3 rounded-sm" style={{ background: s.fill }} />
              {s.label}
            </li>
          ))}
        </ul>
      </div>
      {table ? (
        <table className="w-full text-sm">
          <caption className="sr-only">{caption}</caption>
          <thead>
            <tr className="text-left text-ink-muted">
              <th scope="col" className="py-1 pr-3 font-medium">Day</th>
              <th scope="col" className="py-1 pr-3 text-right font-medium">Started</th>
              {SERIES.map((s) => (
                <th key={s.key} scope="col" className="py-1 pr-3 text-right font-medium">{s.label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {days.map((d) => (
              <tr key={d.day} className="border-t border-border">
                <th scope="row" className="py-1.5 pr-3 text-left font-normal">{dayLabel(d.day)}</th>
                <td className="py-1.5 pr-3 text-right tabular">{d.suppressed ? "Withheld" : d.started}</td>
                {SERIES.map((s) => (
                  <td key={s.key} className="py-1.5 pr-3 text-right tabular">{d.suppressed ? "Withheld" : (d[s.key] ?? 0)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </figure>
  );
}
