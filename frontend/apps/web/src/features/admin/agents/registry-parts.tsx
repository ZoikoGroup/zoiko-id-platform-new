"use client";

import { Search, X, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

/** The building blocks the Agents and Mandates registries share: count cards, a search box, status chips and a footer. Colours come only from the design tokens, so light and dark follow. */

export type StatTone = "neutral" | "ok" | "warn" | "danger" | "info";

const TONE: Record<StatTone, { tile: string; bar: string }> = {
  neutral: { tile: "bg-sunken text-ink-muted", bar: "bg-ink-subtle" },
  ok: { tile: "bg-ok-bg text-ok-fg", bar: "bg-ok-solid" },
  warn: { tile: "bg-warn-bg text-warn-fg", bar: "bg-warn-solid" },
  danger: { tile: "bg-danger-bg text-danger-fg", bar: "bg-danger-solid" },
  info: { tile: "bg-brand-50 text-brand-600", bar: "bg-brand-500" },
};

/** One count: a coloured icon tile, the number, its label, and (when `of` is given) how big a share of the whole it is. */
export function Stat({
  value,
  label,
  icon: Icon,
  tone = "neutral",
  of,
  hint,
}: {
  value: number | string;
  label: string;
  icon?: LucideIcon;
  tone?: StatTone;
  /** The whole this count is part of; draws a thin share bar. */
  of?: number;
  hint?: string;
}) {
  const t = TONE[tone];
  const share = typeof value === "number" && of && of > 0 ? Math.min(100, Math.round((value / of) * 100)) : null;
  return (
    <div className="group relative overflow-hidden rounded-card border border-border bg-surface p-3.5 shadow-card transition-shadow hover:shadow-pop">
      <div className="flex items-center gap-3">
        {Icon ? (
          <span aria-hidden className={`flex size-10 shrink-0 items-center justify-center rounded-xl ${t.tile}`}>
            <Icon className="size-5" />
          </span>
        ) : null}
        <div className="min-w-0">
          <div className="tabular text-2xl font-semibold leading-none text-ink">{value}</div>
          <div className="mt-1.5 truncate text-2xs font-semibold uppercase tracking-wider text-ink-subtle">{label}</div>
        </div>
      </div>
      {hint ? <p className="mt-2 text-xs text-ink-muted">{hint}</p> : null}
      {share !== null ? (
        <div className="mt-3 h-1 w-full overflow-hidden rounded-full bg-sunken" role="presentation">
          <div className={`h-full rounded-full transition-all ${t.bar}`} style={{ width: `${share}%` }} />
        </div>
      ) : null}
    </div>
  );
}

export function StatRow({ children }: { children: ReactNode }) {
  return <div className="grid grid-cols-1 gap-3 p-3 min-[420px]:grid-cols-2 sm:p-4 lg:grid-cols-4">{children}</div>;
}

export type ChipOption = { id: string; label: string; count?: number };

/** The status filter as a row of chips, each with how many rows it holds. Pressing the chosen one again does nothing; "All" clears. */
export function StatusChips({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: ChipOption[] }) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-1.5">
      {options.map((o) => {
        const on = o.id === value;
        const empty = o.count === 0 && !on;
        return (
          <button
            key={o.id}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(o.id)}
            className={`inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 ${
              on
                ? "border-brand-600 bg-brand-600 text-on-brand shadow-card"
                : empty
                  ? "border-border bg-surface text-ink-subtle hover:bg-hover"
                  : "border-border bg-surface text-ink hover:border-border-strong hover:bg-hover"
            }`}
          >
            {o.label}
            {o.count !== undefined ? (
              <span className={`tabular rounded-full px-1.5 text-2xs ${on ? "bg-white/20 text-on-brand" : "bg-sunken text-ink-muted"}`}>{o.count}</span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

export function RegistryToolbar({
  search,
  onSearch,
  searchLabel,
  placeholder,
  filterLabel,
  filter,
  onFilter,
  options,
}: {
  search: string;
  onSearch: (v: string) => void;
  searchLabel: string;
  placeholder: string;
  filterLabel: string;
  filter: string;
  onFilter: (v: string) => void;
  options: ChipOption[];
}) {
  return (
    <div className="space-y-3 border-t border-border p-3 sm:p-4">
      <label className="relative block">
        <span className="sr-only">{searchLabel}</span>
        <Search aria-hidden className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-ink-subtle" />
        <input
          value={search}
          onChange={(e) => onSearch(e.target.value)}
          placeholder={placeholder}
          className="h-10 w-full rounded-control border border-border bg-canvas ps-9 pe-9 text-sm text-ink outline-none transition-colors placeholder:text-ink-subtle focus-visible:border-brand-500 focus-visible:bg-surface focus-visible:ring-2 focus-visible:ring-brand-500"
        />
        {search ? (
          <button
            type="button"
            aria-label="Clear search"
            onClick={() => onSearch("")}
            className="absolute end-2 top-1/2 grid size-6 -translate-y-1/2 place-items-center rounded-full text-ink-subtle hover:bg-hover hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
          >
            <X aria-hidden className="size-3.5" />
          </button>
        ) : null}
      </label>
      <StatusChips label={filterLabel} value={filter} onChange={onFilter} options={options} />
    </div>
  );
}

/** A coloured initial in a circle, to give a row an identity at a glance. The colour comes from the name, so the same agent always looks the same. */
export function Avatar({ name, size = "md" }: { name: string; size?: "sm" | "md" }) {
  const palette = ["bg-brand-50 text-brand-700", "bg-ok-bg text-ok-fg", "bg-warn-bg text-warn-fg", "bg-info-bg text-info-fg", "bg-danger-bg text-danger-fg"];
  let h = 0;
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const initial = (name.trim()[0] ?? "?").toUpperCase();
  return (
    <span aria-hidden className={`grid shrink-0 place-items-center rounded-full font-semibold ${size === "sm" ? "size-7 text-xs" : "size-9 text-sm"} ${palette[h % palette.length]}`}>
      {initial}
    </span>
  );
}

export function RegistryFooter({ children }: { children: ReactNode }) {
  return <p className="border-t border-border bg-canvas/50 px-3 py-2.5 text-xs text-ink-subtle sm:px-4">{children}</p>;
}
