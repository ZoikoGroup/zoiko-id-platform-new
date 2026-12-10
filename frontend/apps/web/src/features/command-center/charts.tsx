"use client";

import { useId, useState } from "react";

import { dayLabel, dayTotals, niceScale, type Day } from "./logic";

/** The three states a session can end a day in. Colour is the app's own status colours, and never the only signal: every segment is named in the legend, in the hover card and in the table view. */
const SERIES = [
  { key: "verified", label: "Verified", fill: "var(--color-ok-solid)" },
  { key: "not_verified", label: "Not verified", fill: "var(--color-danger-solid)" },
  { key: "unfinished", label: "Not finished", fill: "var(--color-border-strong)" },
] as const;

const W = 640;
const H = 220;
const PAD = { top: 12, right: 8, bottom: 28, left: 34 };

/** Sessions per day, stacked by how they ended. Reads at a glance: how busy each day was and how much of it ended well. A day with too few sessions to show safely is drawn as a dashed, empty column and says "withheld". */
export function DailyChart({ days, caption }: { days: Day[]; caption: string }) {
  const [at, setAt] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  const id = useId();
  if (!days.length) return <p className="text-sm text-ink-muted">{caption}: no sessions were started in this window.</p>;

  const shownMax = Math.max(0, ...days.map((d) => (d.suppressed ? 0 : (d.started ?? 0))));
  const { top, step } = niceScale(shownMax);
  const innerW = W - PAD.left - PAD.right;
  const innerH = H - PAD.top - PAD.bottom;
  const slot = innerW / days.length;
  const bar = Math.min(44, slot * 0.62);
  const y = (v: number) => PAD.top + innerH - (v / top) * innerH;
  const ticks = Array.from({ length: top / step + 1 }, (_, i) => i * step);
  const every = Math.ceil(days.length / 10); // at most about ten day labels
  const totals = dayTotals(days);
  const hover = at === null ? null : days[at];

  return (
    <figure className="space-y-3" aria-labelledby={`${id}-cap`}>
      <figcaption id={`${id}-cap`} className="text-sm font-medium text-ink">{caption}</figcaption>
      <ul className="grid gap-3 sm:grid-cols-3" aria-label="Legend">
        {SERIES.map((s) => (
          <li key={s.key} className="flex items-center gap-3 rounded-xl border border-border bg-sunken p-4">
            <span aria-hidden="true" className="inline-block h-4 w-4 rounded-full" style={{ background: s.fill }} />
            <span>
              <span className="block text-sm font-medium text-ink">{s.label}</span>
              <span className="block text-base font-semibold tabular text-ink">{new Intl.NumberFormat().format(totals[s.key])}</span>
              <span className="block text-xs text-ink-muted">{totals.started ? Math.round((totals[s.key] / totals.started) * 100) : 0}% of {totals.started} started</span>
            </span>
          </li>
        ))}
      </ul>
      <div className="relative">
        <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label={`${caption}. ${totals.started} sessions started: ${totals.verified} verified, ${totals.not_verified} not verified, ${totals.unfinished} not finished.`}>
          {ticks.map((t) => (
            <g key={t}>
              <line x1={PAD.left} x2={W - PAD.right} y1={y(t)} y2={y(t)} stroke="var(--color-border)" strokeWidth={1} />
              <text x={PAD.left - 6} y={y(t)} textAnchor="end" dominantBaseline="middle" fontSize={11} fill="var(--color-ink-subtle)" className="tabular">
                {t}
              </text>
            </g>
          ))}
          {days.map((d, i) => {
            const x = PAD.left + slot * i + (slot - bar) / 2;
            const hidden = d.suppressed || d.started === null;
            let used = 0;
            return (
              <g key={d.day}>
                {hidden ? (
                  <rect x={x} y={y(top * 0.18)} width={bar} height={y(0) - y(top * 0.18)} rx={4} fill="none" stroke="var(--color-border-strong)" strokeDasharray="4 3" strokeWidth={1.5} />
                ) : (
                  SERIES.map((s) => {
                    const v = d[s.key] ?? 0;
                    if (!v) return null;
                    const h = (v / top) * innerH;
                    const seg = (
                      <rect key={s.key} x={x} y={y(used) - h} width={bar} height={Math.max(1, h)} rx={used === 0 ? 3 : 0} fill={s.fill} stroke="var(--color-surface)" strokeWidth={2} />
                    );
                    used += v;
                    return seg;
                  })
                )}
                {i % every === 0 ? (
                  <text x={x + bar / 2} y={H - 8} textAnchor="middle" fontSize={11} fill="var(--color-ink-muted)">
                    {dayLabel(d.day)}
                  </text>
                ) : null}
                {/* a hit target taller and wider than the bar, reachable by mouse, touch and keyboard */}
                <rect
                  x={PAD.left + slot * i}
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
        </svg>
        {hover ? (
          <div
            className="pointer-events-none absolute top-2 z-10 min-w-40 rounded-md border border-border bg-raised p-2 text-xs shadow-md"
            style={{ left: `${Math.min(78, Math.max(0, ((PAD.left + slot * (at ?? 0)) / W) * 100))}%` }}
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
      <button type="button" className="text-xs text-ink-muted underline" onClick={() => setTable(!table)} aria-expanded={table}>
        {table ? "Hide the table" : "Show as a table"}
      </button>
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
