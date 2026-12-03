import type { InventoryCheck, InventoryClaim, InventoryCredential, InventoryState } from "@zoiko/api-client";

export const PAGE_SIZE = 25;
export const INVENTORY_KEY = ["admin", "credentials", "inventory"];

export const CLAIMS: InventoryClaim[] = ["Identity", "Authority", "Qualification", "Other"];
export const STATES: InventoryState[] = ["ACTIVE", "ATTENTION", "SUSPENDED", "REVOKED", "EXPIRED"];

const REASONS: Record<string, string> = {
  SOURCE_UNRESOLVED: "The issuer does not resolve to a current trust record, so a valid signature is not enough to rely on this credential.",
  TYPE_NOT_COVERED_BY_ISSUER_TRUST: "The issuer is trusted, but not for this credential type.",
  STATUS_UNKNOWN: "The status list entry could not be read.",
};

const CHECKS: Record<InventoryCheck["check"], string> = {
  status_list: "Status list entry reads valid",
  not_expired: "Not past its expiry",
  issuer_resolved: "Issuer resolves to a current trust record",
};

export const reasonText = (code: string) => REASONS[code] ?? code.toLowerCase().replaceAll("_", " ");
export const checkLabel = (c: InventoryCheck["check"]) => CHECKS[c];

/** The issuer cell: the issuer's name, or the plain words "Source unresolved". */
export const issuerText = (c: Pick<InventoryCredential, "issuer_label">) => c.issuer_label ?? "Source unresolved";

/** "Dec 20": the design shows day and month only; the full timestamp stays in the Inspect panel. */
export function shortDate(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", timeZone: "UTC" });
}

/** "14:30 UTC" for the "as of" line. */
export function utcClock(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "—" : `${d.toISOString().slice(11, 16)} UTC`;
}

/** Only an ACTIVE or SUSPENDED status list entry can still be changed; the others are settled. */
export function statusActions(c: Pick<InventoryCredential, "status">): ("suspend" | "reinstate" | "revoke")[] {
  if (c.status === "VALID") return ["suspend", "revoke"];
  if (c.status === "SUSPENDED") return ["reinstate", "revoke"];
  return [];
}

export function pageSummary(matched: number, page: number, pageSize: number): string {
  if (!matched) return "No matching credentials";
  const from = (page - 1) * pageSize + 1;
  const to = Math.min(matched, page * pageSize);
  return `${from}–${to} of ${matched} credentials`;
}
