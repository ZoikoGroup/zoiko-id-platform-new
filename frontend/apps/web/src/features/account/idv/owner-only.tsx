"use client";

import { Banner, LoadingRows } from "@zoiko/ui";
import type { ReactNode } from "react";

import { standing, useTenant } from "@/features/onboarding/shared";

/** Whether this person completes identity verification: the company's owner, a registrant being confirmed as owner, or the one person of a personal workspace. Everyone else was invited to the
 * company by an owner or an administrator, so they are not asked to verify. This only decides what is shown; the cell still decides each request. */
export function canVerifyIdentity(me: ReturnType<typeof standing>): boolean {
  return me.isOwner || me.pendingOwner || me.personal;
}

/** The identity verification pages are for the owner only. Anyone else who opens one by its address is told so instead. */
export function OwnerOnly({ children }: { children: ReactNode }) {
  const company = useTenant();
  if (company.isLoading) return <LoadingRows rows={2} />;
  // If the company could not be read, the page is shown as before: the cell is what refuses a request, not this screen.
  if (company.data && !canVerifyIdentity(standing(company.data))) {
    return (
      <Banner tone="info" title="Only the company owner verifies their identity">
        You were invited to this company, so you do not need to verify your identity here. If you think you should, ask the company owner.
      </Banner>
    );
  }
  return <>{children}</>;
}
