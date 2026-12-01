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
    <div className="-mx-4 -mt-6 border-b border-border bg-gradient-to-br from-surface via-surface to-brand-50 px-4 pb-6 pt-5 sm:-mx-6 sm:px-6 lg:pt-8">
      <div className="flex flex-wrap items-start gap-4 sm:gap-5">
        <div className="flex size-12 shrink-0 items-center justify-center rounded-2xl border border-border bg-surface shadow-card sm:size-16">
          <Icon aria-hidden className="size-6 text-brand-600 sm:size-8" />
        </div>
        <div className="min-w-0 basis-full sm:basis-auto sm:flex-1">
          <h1 className="font-display text-[1.75rem] font-bold leading-tight tracking-tight text-ink sm:text-[2.5rem]">{title}</h1>
          {description ? <p className="mt-1 max-w-3xl text-[0.95rem] text-ink-muted sm:text-lg">{description}</p> : null}
        </div>
        {actions ? <div className="flex w-full flex-wrap items-center gap-3 sm:w-auto">{actions}</div> : null}
      </div>
      {children}
    </div>
  );
}
