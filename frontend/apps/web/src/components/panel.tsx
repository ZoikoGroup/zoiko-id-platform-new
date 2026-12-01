"use client";

import { cn } from "@zoiko/ui";
import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

/** The design's card: a white panel with an icon tile, a serif title and an optional one-line explanation above its content. Compact on phones. */
export function Panel({
  icon: Icon,
  title,
  description,
  actions,
  children,
  className,
}: {
  icon: LucideIcon;
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("overflow-hidden rounded-xl border border-border bg-surface shadow-card", className)}>
      <header className="flex flex-wrap items-center gap-3 border-b border-border bg-canvas/60 px-4 py-3 sm:px-5">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-brand-50 text-brand-600">
          <Icon aria-hidden className="size-4" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="font-display text-base font-semibold text-ink sm:text-lg">{title}</h2>
          {description ? <p className="text-xs text-ink-muted sm:text-sm">{description}</p> : null}
        </div>
        {actions}
      </header>
      {children}
    </section>
  );
}
