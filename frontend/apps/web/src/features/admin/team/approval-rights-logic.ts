import type { AccessRequest, ApprovalKind, ApprovalRight } from "@zoiko/api-client";

/** The words for what a member may approve, in the order the Owner sees them. The server owns the list; this is only the fallback label. */
export const KIND_LABEL: Record<ApprovalKind, string> = {
  BILLS: "Supplier bills",
  PURCHASES: "Purchase orders",
  PAYMENTS: "Payment batches",
};
export const KIND_ORDER: ApprovalKind[] = ["BILLS", "PURCHASES", "PAYMENTS"];

export type Draft = { person: string; kinds: ApprovalKind[]; amount: string; currency: string; days: string };

/** Why the form cannot be sent yet, or null. The server checks everything again; this only saves a round trip. */
export function problem(d: Draft, maxDays: number): string | null {
  if (!d.person) return "Choose a person.";
  if (d.kinds.length === 0) return "Choose what they may approve.";
  const amount = Number(d.amount);
  if (d.amount.trim() === "" || !Number.isFinite(amount) || amount <= 0) return "Set a limit above zero.";
  if (!/^[A-Za-z]{3}$/.test(d.currency.trim())) return "The currency is three letters, such as USD.";
  const days = Number(d.days);
  if (!Number.isInteger(days) || days < 1 || days > maxDays) return `Choose between 1 and ${maxDays} days.`;
  return null;
}

/** "Supplier bills and payment batches, up to 500.00 EUR". */
export function describe(r: Pick<ApprovalRight, "kinds" | "limit">): string {
  const names = KIND_ORDER.filter((k) => r.kinds.includes(k)).map((k) => KIND_LABEL[k].toLowerCase());
  const what = names.length <= 1 ? (names[0] ?? "nothing") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  const text = what.charAt(0).toUpperCase() + what.slice(1);
  return r.limit ? `${text}, up to ${Number(r.limit.amount).toFixed(2)} ${r.limit.currency}` : text;
}

export type RightState = "ACTIVE" | "ENDING_SOON" | "ENDED";
const WEEK = 7 * 24 * 60 * 60 * 1000;

export function stateOf(r: Pick<ApprovalRight, "valid_to" | "status">, nowMs: number): RightState {
  if (r.status !== "ACTIVE") return "ENDED";
  if (!r.valid_to) return "ACTIVE";
  const end = Date.parse(r.valid_to);
  if (Number.isNaN(end) || end <= nowMs) return "ENDED";
  return end - nowMs <= WEEK ? "ENDING_SOON" : "ACTIVE";
}

export const NEVER_APPROVED =
  "Approval rights never cover role grants, ownership transfer or billing access. Those keep their own independent approval.";

/** The authority actions behind each kind: the same three the server gives (domain/approval_rights.py). */
export const KIND_ACTION: Record<ApprovalKind, string> = {
  BILLS: "invoice.approve",
  PURCHASES: "purchase.approve",
  PAYMENTS: "payment.release",
};

export function kindsOfActions(actions: readonly string[]): ApprovalKind[] {
  return KIND_ORDER.filter((k) => actions.includes(KIND_ACTION[k]));
}

/** A request is about approval rights when every action it asks for is one of the three. Other access requests are not shown here. */
export function isApprovalRequest(r: Pick<AccessRequest, "actions">): boolean {
  return r.actions.length > 0 && r.actions.every((a) => kindsOfActions([a]).length === 1);
}

/** What the Owner's give form starts with when they answer a member's request: the person, what they asked for, their limit, the usual length. */
export function draftFromRequest(r: Pick<AccessRequest, "actions" | "value_limit" | "requester_principal_id">, defaultDays: number): Draft {
  return {
    person: r.requester_principal_id ?? "",
    kinds: kindsOfActions(r.actions),
    amount: r.value_limit ? String(Number(r.value_limit.amount)) : "",
    currency: r.value_limit?.currency ?? "USD",
    days: String(defaultDays),
  };
}

/** The member's own ask, as the server takes it. Null when the form is not ready. */
export function requestBody(kinds: ApprovalKind[], amount: string, currency: string, reason: string) {
  const n = Number(amount);
  if (kinds.length === 0 || amount.trim() === "" || !Number.isFinite(n) || n <= 0) return null;
  if (!/^[A-Za-z]{3}$/.test(currency.trim()) || reason.trim().length < 5) return null;
  return { actions: KIND_ORDER.filter((k) => kinds.includes(k)).map((k) => KIND_ACTION[k]), value_amount: amount.trim(), value_currency: currency.trim().toUpperCase(), reason: reason.trim() };
}
