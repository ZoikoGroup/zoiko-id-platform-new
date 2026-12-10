"use client";

import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

/** The building blocks of the Verify Dashboard redesign: the page header, the coloured figure tiles, the white section cards with an icon, and the small status pills. Presentation only: every number
 * shown in them comes from the caller, which reads it from the platform. */

export type Tone = "brand" | "ok" | "neutral" | "warn" | "danger";

const TILE: Record<Tone, { box: string; icon: string }> = {
  brand: { box: "border-[#93C5FD] bg-[#EFF6FF] dark:border-brand-500/50 dark:bg-brand-50", icon: "bg-[#2563EB] text-white" },
  ok: { box: "border-[#86EFAC] bg-[#F0FDF4] dark:border-emerald-700/60 dark:bg-emerald-950/40", icon: "bg-[#16A34A] text-white" },
  neutral: { box: "border-[#CBD5E1] bg-[#F8FAFC] dark:border-border-strong dark:bg-sunken", icon: "bg-[#94A3B8] text-white" },
  warn: { box: "border-[#FCD34D] bg-[#FFFBEB] dark:border-amber-700/60 dark:bg-amber-950/40", icon: "bg-[#F59E0B] text-white" },
  danger: { box: "border-[#FCA5A5] bg-[#FEF2F2] dark:border-red-800/60 dark:bg-red-950/40", icon: "bg-[#DC2626] text-white" },
};

const PILL: Record<Tone, string> = {
  brand: "bg-[#EFF6FF] text-[#1D4ED8] dark:bg-brand-50 dark:text-brand-400",
  ok: "bg-[#DCFCE7] text-[#15803D] dark:bg-emerald-950/60 dark:text-emerald-300",
  neutral: "bg-[#F1F5F9] text-[#475569] dark:bg-sunken dark:text-ink-muted",
  warn: "bg-[#FEF3C7] text-[#B45309] dark:bg-amber-950/60 dark:text-amber-300",
  danger: "bg-[#FEE2E2] text-[#B91C1C] dark:bg-red-950/60 dark:text-red-300",
};

/** The page title with its icon box, a short description and the soft ribbon on the right, as on the other redesigned pages. */
export function DashboardHero({ icon: Icon, title, description }: { icon: LucideIcon; title: string; description: string }) {
  return (
    <header className="relative overflow-hidden rounded-2xl border border-border/80 bg-surface px-6 py-6 shadow-[0_1px_3px_rgba(15,23,42,0.04)] sm:px-8">
      <svg aria-hidden="true" viewBox="0 0 560 160" preserveAspectRatio="none" className="pointer-events-none absolute inset-y-0 end-0 h-full w-72 sm:w-[26rem] lg:w-[32rem]">
        <defs>
          <linearGradient id="zid-verify-ribbon-a" x1="0%" y1="100%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#38BDF8" stopOpacity="0" />
            <stop offset="55%" stopColor="#38BDF8" stopOpacity="0.16" />
            <stop offset="100%" stopColor="#2563EB" stopOpacity="0.45" />
          </linearGradient>
          <linearGradient id="zid-verify-ribbon-b" x1="10%" y1="100%" x2="100%" y2="10%">
            <stop offset="0%" stopColor="#22D3EE" stopOpacity="0" />
            <stop offset="60%" stopColor="#06B6D4" stopOpacity="0.22" />
            <stop offset="100%" stopColor="#3B82F6" stopOpacity="0.55" />
          </linearGradient>
        </defs>
        <path d="M40 160 C 170 155, 340 120, 560 12 L 560 160 Z" fill="url(#zid-verify-ribbon-a)" />
        <path d="M120 160 C 260 142, 405 104, 560 28 L 560 66 C 415 124, 285 152, 165 160 Z" fill="url(#zid-verify-ribbon-b)" />
      </svg>
      <div className="relative z-10 flex items-center gap-4 sm:gap-5">
        <span className="flex size-14 shrink-0 items-center justify-center rounded-2xl border border-[#DBEAFE] bg-white text-[#2563EB] shadow-[0_2px_8px_rgba(37,99,235,0.10)] dark:border-brand-200/40 dark:bg-raised dark:text-brand-500">
          <Icon aria-hidden="true" className="size-7" />
        </span>
        <div className="min-w-0">
          <h1 className="font-serif text-[28px] font-bold leading-tight tracking-tight text-ink sm:text-[34px]">{title}</h1>
          <p className="mt-1 max-w-3xl text-sm leading-relaxed text-ink-muted">{description}</p>
        </div>
      </div>
    </header>
  );
}

/** A small rounded label with an optional icon, used for the header chips and the table's states. */
export function Pill({ tone = "neutral", icon: Icon, children }: { tone?: Tone; icon?: LucideIcon; children: ReactNode }) {
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-3 py-1 text-xs font-bold ${PILL[tone]}`}>
      {Icon ? <Icon aria-hidden="true" className="size-3.5" /> : null}
      {children}
    </span>
  );
}

/** One coloured figure: an icon square, a small capital label, the number and a hint. */
export function FigureTile({ tone, icon: Icon, label, value, hint }: { tone: Tone; icon: LucideIcon; label: string; value: ReactNode; hint: string }) {
  const t = TILE[tone];
  return (
    <div className={`rounded-2xl border-2 p-4 shadow-[0_1px_3px_rgba(15,23,42,0.05)] ${t.box}`}>
      <span className={`flex size-8 items-center justify-center rounded-lg ${t.icon}`}>
        <Icon aria-hidden="true" className="size-4" />
      </span>
      <p className="mt-3 text-[11px] font-bold uppercase tracking-wide text-ink-muted">{label}</p>
      <p className="tabular mt-1 font-serif text-3xl font-bold text-ink">{value}</p>
      <p className="mt-1 text-xs text-ink-muted">{hint}</p>
    </div>
  );
}

/** A white section card whose header carries an icon box, a serif title, a description and optional actions. */
export function SectionCard({
  icon: Icon,
  title,
  description,
  actions,
  children,
  flush = false,
  className = "",
}: {
  icon: LucideIcon;
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  flush?: boolean;
  className?: string;
}) {
  return (
    <section aria-label={title} className={`overflow-hidden rounded-2xl border border-border/90 bg-surface shadow-[0_2px_8px_rgba(7,20,38,0.05)] ${className}`}>
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border/80 px-5 py-4 sm:px-6">
        <div className="flex min-w-0 items-start gap-3.5">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-[#EFF6FF] text-[#2563EB] dark:bg-brand-50 dark:text-brand-500">
            <Icon aria-hidden="true" className="size-5" />
          </span>
          <div className="min-w-0">
            <h2 className="font-serif text-lg font-bold leading-snug text-ink sm:text-xl">{title}</h2>
            {description ? <p className="mt-0.5 text-sm text-ink-muted">{description}</p> : null}
          </div>
        </div>
        {actions ? <div className="shrink-0">{actions}</div> : null}
      </div>
      <div className={flush ? "" : "px-5 py-5 sm:px-6"}>{children}</div>
    </section>
  );
}

/** A tinted note inside a card: an icon, a bold line, a sentence and an optional button. */
export function NoteBox({ tone, icon: Icon, title, children, action }: { tone: "warn" | "info" | "ok"; icon: LucideIcon; title: ReactNode; children?: ReactNode; action?: ReactNode }) {
  const box =
    tone === "warn"
      ? "border-[#F5C582] bg-[#FFFBEB] dark:border-amber-700/60 dark:bg-amber-950/40"
      : tone === "ok"
        ? "border-[#86EFAC] bg-[#F0FDF4] dark:border-emerald-700/60 dark:bg-emerald-950/40"
        : "border-border bg-surface border-s-4 border-s-[#1E293B] dark:border-s-brand-500";
  const icon = tone === "warn" ? "bg-[#FEF3C7] text-[#B45309]" : tone === "ok" ? "bg-[#DCFCE7] text-[#15803D]" : "bg-[#EFF6FF] text-[#2563EB]";
  return (
    <div className={`flex items-start gap-3 rounded-xl border px-4 py-3.5 text-sm ${box}`}>
      <span className={`flex size-8 shrink-0 items-center justify-center rounded-lg ${icon} dark:bg-transparent`}>
        <Icon aria-hidden="true" className="size-4" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <p className="font-semibold text-ink">{title}</p>
          {action}
        </div>
        {children ? <div className="mt-1 text-ink-muted">{children}</div> : null}
      </div>
    </div>
  );
}
