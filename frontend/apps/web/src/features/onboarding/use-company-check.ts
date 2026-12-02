"use client";

import type { OrgOnboarding } from "@zoiko/api-client";

import { useCellQuery } from "@/lib/cell";

import { companyCheck, type CompanyCheck } from "./company-check";
import { useTenant } from "./shared";

/** The same key family as the Organization Setup page, so the two always show one answer and one refresh updates both. */
export const ORG_SETUP_KEY = ["org-onboarding"];

/** Whether the company is verified, as the server says it for this workspace (see `company-check.ts`). While it loads, `pending` is true and nothing is claimed. */
export function useCompanyCheck(): { check: CompanyCheck; setup: OrgOnboarding | undefined; pending: boolean } {
  const tenant = useTenant();
  const orgId = tenant.data?.tenant_id ?? null;
  const q = useCellQuery([...ORG_SETUP_KEY, orgId], (api) => api.org.onboarding(orgId as string), { enabled: Boolean(orgId) });
  const pending = (tenant.isPending && tenant.fetchStatus !== "idle") || (Boolean(orgId) && q.isPending && q.fetchStatus !== "idle");
  return { check: companyCheck(q.data), setup: q.data, pending };
}
