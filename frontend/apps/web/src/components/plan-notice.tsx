"use client";

import { Banner } from "@zoiko/ui";
import Link from "next/link";
import { usePathname } from "next/navigation";

import { useCellQuery } from "@/lib/cell";

import { SCREEN_FEATURE, missingFeature } from "./plan-notice-logic";

/** Above a screen whose feature the company's plan does not include, before anyone fills in a form. Silent for a person who may not read the plan. */
export function PlanNotice() {
  const path = usePathname() ?? "";
  const gated = SCREEN_FEATURE.some(([p]) => path === p || path.startsWith(`${p}/`));
  const view = useCellQuery(["billing", "effective"], (a) => a.billing.effective(), { enabled: gated });
  const f = missingFeature(path, view.data);
  if (!f) return null;
  const enforced = f.enforced ?? view.data?.commercial_enforcement === "enforce";
  return (
    <div className="mb-4">
      <Banner tone={enforced ? "warn" : "info"} title={`${f.name} is not part of your plan`}>
        {enforced ? "You can read and stop what you already have, but not add to it." : "It works for now. It will stop taking new work when plan limits apply."}{" "}
        <Link className="font-medium underline" href="/admin/billing">
          See plans and billing
        </Link>
        .
      </Banner>
    </div>
  );
}
