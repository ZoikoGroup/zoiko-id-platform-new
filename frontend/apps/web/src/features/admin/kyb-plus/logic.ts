import type { KybPlus as KP } from "@zoiko/api-client";

/** ZID-CP-WF06 section 05: each claim family has its own states; they are never merged into one "verified" badge. */
export const CLAIM_STATES: Record<KP.ClaimFamily, string[]> = {
  LEGAL_EXISTENCE: ["UNVERIFIED", "DOCS_REVIEWED", "REGISTRY_MATCHED", "CONFLICT", "STALE"],
  OWNERSHIP_CONTROL: ["UNRESOLVED", "PARTIAL", "RECONCILED", "DISPUTED", "STALE"],
  PERSON_IDENTITY: ["UNVERIFIED", "VERIFIED_AT_LEVEL", "EXPIRED", "WITHDRAWN"],
  AUTHORITY: ["CLAIMED", "EVIDENCED", "APPROVED_FOR_ACTION", "SUSPENDED", "REVOKED", "EXPIRED"],
};

export const CLAIM_LABEL: Record<KP.ClaimFamily, string> = {
  LEGAL_EXISTENCE: "Legal existence",
  OWNERSHIP_CONTROL: "Ownership & control",
  PERSON_IDENTITY: "People",
  AUTHORITY: "Authority to act",
};

export const DOC_KINDS = ["OFFICE_RECORD", "CONSTITUTION", "BOARD_RESOLUTION", "POWER_OF_ATTORNEY", "SIGNED_DELEGATION", "VLEI_ROLE"];
export const ISSUER_CLASSES = ["GOVERNMENT", "ORGANIZATION", "NOTARIZED", "QVI_VLEI", "DOCUMENT_REVIEWED"];
export const CONTROL_TYPES = ["APPOINTMENT", "VETO", "AGREEMENT", "SENIOR_MANAGEMENT", "OTHER"];
export const OWNER_KINDS = ["PERSON", "COMPANY", "TRUST", "ARRANGEMENT", "LISTED_COMPANY", "GOVERNMENT"];

/** Comma- or space-separated values, trimmed and de-duplicated, in the order typed. */
export function list(text: string): string[] {
  return [...new Set(text.split(/[\s,]+/).map((x) => x.trim()).filter(Boolean))];
}

/** Words for a code: REGISTRY_MATCHED -> Registry matched. */
export function words(code: string): string {
  const t = code.replaceAll("_", " ").toLowerCase();
  return t.charAt(0).toUpperCase() + t.slice(1);
}

/** A fresh single-use nonce for one verification (QA-46). */
export function nonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** The verifier's answer in plain words. Unknown status is never shown as valid. */
export function verdict(v: KP.Verification): { tone: "ok" | "warn" | "info"; title: string } {
  if (v.decision === "AUTHORIZED") return { tone: "ok", title: "Authorized for this transaction" };
  if (v.decision === "UNKNOWN_CURRENT_STATUS") return { tone: "info", title: "Current status unknown: do not rely on it for a sensitive action" };
  return { tone: "warn", title: `Not authorized: ${words(v.reason)}` };
}
