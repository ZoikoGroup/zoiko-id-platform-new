"use client";

import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

/** The design's page header band: icon tile, serif title, one-line description and the page's main actions, on a
 * light wash that fades to blue at the end. Pages put their tabs in `children` when the tabs sit inside the band. */
export function PageHero({
  icon: Icon,
  title,
  description,
  actions,
  children,
}: {
  icon: LucideIcon;
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="-mx-4 -mt-6 border-b border-border bg-gradient-to-br from-surface via-surface to-brand-50 px-4 pb-4 pt-4 sm:-mx-6 sm:px-6 lg:pt-5">
      <div className="flex flex-wrap items-center gap-3 sm:gap-4">
        <div className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-border bg-surface shadow-card sm:size-12">
          <Icon aria-hidden className="size-5 text-brand-600 sm:size-6" />
        </div>
        <div className="min-w-0 flex-1">
          <h1 className="font-display text-2xl font-bold leading-tight tracking-tight text-ink sm:text-[1.75rem]">{title}</h1>
          {description ? <p className="mt-0.5 max-w-3xl text-sm text-ink-muted">{description}</p> : null}
        </div>
        {actions ? <div className="flex w-full flex-wrap items-center gap-3 sm:w-auto">{actions}</div> : null}
      </div>
      {children}
    </div>
  );
}
