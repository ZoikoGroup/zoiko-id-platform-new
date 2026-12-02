"use client";

import { Search } from "lucide-react";
import type { ReactNode } from "react";

/** The small building blocks the Agents and Mandates registries share: counts, a search box and a state filter. */

export function Stat({ value, label }: { value: number | string; label: string }) {
  return (
    <div className="rounded-card border border-border bg-canvas px-3 py-2.5">
      <div className="text-xl font-semibold leading-none text-ink">{value}</div>
      <div className="mt-1.5 text-2xs font-semibold uppercase tracking-wider text-ink-subtle">{label}</div>
    </div>
  );
}

export function StatRow({ children }: { children: ReactNode }) {
  return <div className="grid grid-cols-3 gap-2 p-3 sm:gap-3 sm:p-4">{children}</div>;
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
  options: { id: string; label: string }[];
}) {
  return (
    <div className="flex flex-wrap gap-2 border-t border-border p-3 sm:p-4">
      <label className="relative min-w-0 flex-1 basis-48">
        <span className="sr-only">{searchLabel}</span>
        <Search aria-hidden className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-ink-subtle" />
        <input
          value={search}
          onChange={(e) => onSearch(e.target.value)}
          placeholder={placeholder}
          className="h-9 w-full rounded-control border border-border bg-surface ps-9 pe-3 text-sm text-ink outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
        />
      </label>
      <label>
        <span className="sr-only">{filterLabel}</span>
        <select
          value={filter}
          onChange={(e) => onFilter(e.target.value)}
          className="h-9 rounded-control border border-border bg-surface px-3 text-sm font-medium text-ink outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
        >
          {options.map((o) => (
            <option key={o.id} value={o.id}>
              {o.label}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}

export function RegistryFooter({ children }: { children: ReactNode }) {
  return <p className="border-t border-border px-3 py-2.5 text-xs text-ink-subtle sm:px-4">{children}</p>;
}
