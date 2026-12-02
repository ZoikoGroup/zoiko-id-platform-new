"use client";

import { cn, type EnvironmentKind } from "@zoiko/ui";
import { FlaskConical, Layers } from "lucide-react";

/** The environment as a pill: always a text label, with an icon, so it never relies on colour alone (UX-04). Readable in light and dark. */
export function EnvPill({ environment, className }: { environment: EnvironmentKind; className?: string }) {
  const prod = environment === "production";
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold uppercase tracking-wide",
        prod ? "bg-env-pill/25 text-ink ring-1 ring-env-pill/50" : "border border-dashed border-border-strong bg-sunken text-ink-muted",
        className,
      )}
    >
      {prod ? <Layers aria-hidden className="size-3.5 text-env-pill" /> : <FlaskConical aria-hidden className="size-3.5" />}
      {environment}
    </span>
  );
}
