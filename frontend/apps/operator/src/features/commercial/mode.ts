"use client";

import { useCellQuery } from "@/lib/op";

/** Whether this cell runs the operator plane in direct mode (one operator account manages everything that does not
 * touch customer data, with no access request or second approver). Unknown until loaded: treated as governed. */
export function useDirectMode(): boolean {
  const caps = useCellQuery(["operator", "capabilities"], (api) => api.capabilities());
  return caps.data?.mode === "direct";
}

/** Whether one operator may take every side of an approval (CR-195): direct mode, or governed mode with the single-approver
 * setting. Unlike direct mode it keeps the access requests and approvals, so only the wording about a second person changes. */
export function useSingleApprover(): boolean {
  const caps = useCellQuery(["operator", "capabilities"], (api) => api.capabilities());
  return caps.data?.mode === "direct" || caps.data?.single_approver === true;
}
