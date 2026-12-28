"use client";

import { Button, type ButtonProps } from "@zoiko/ui";
import { Lock } from "lucide-react";
import { usePathname } from "next/navigation";

import { useCellQuery } from "@/lib/cell";

import { SCREEN_FEATURE, missingFeature } from "./plan-notice-logic";

/** Whether this screen's feature is outside the company's plan. Silent off gated screens and for a person who may not read the plan. */
export function usePlanLock() {
  const path = usePathname() ?? "";
  const gated = SCREEN_FEATURE.some(([p]) => path === p || path.startsWith(`${p}/`));
  const view = useCellQuery(["billing", "effective"], (a) => a.billing.effective(), { enabled: gated });
  const feature = missingFeature(path, view.data);
  return { feature, enforced: feature?.enforced ?? view.data?.commercial_enforcement === "enforce" };
}

/** A button that adds something the plan must include: it carries a lock when the plan does not, and is off once plan limits apply. The notice above the screen says why; the server decides. */
export function LockedButton({ icon, isDisabled, children, ...props }: ButtonProps) {
  const { feature, enforced } = usePlanLock();
  return (
    <Button {...props} icon={feature ? <Lock aria-hidden className="size-4" /> : icon} isDisabled={isDisabled || (Boolean(feature) && enforced)}>
      {children}
      {feature ? <span className="sr-only"> (not in your plan)</span> : null}
    </Button>
  );
}
