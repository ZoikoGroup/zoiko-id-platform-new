import type { Payables as AP } from "@zoiko/api-client";

/** Pure rules for the Bills & payments screens (CR-190). The cell decides everything; these only explain it and catch typing mistakes early. */

type Tone = "ok" | "warn" | "danger" | "info" | "neutral" | "brand";

export const BILL_STATUS: Record<AP.BillStatus, { label: string; tone: Tone }> = {
  DRAFT: { label: "Draft", tone: "neutral" },
  PENDING: { label: "New", tone: "info" },
  ON_HOLD: { label: "On hold", tone: "warn" },
  AWAITING_APPROVAL: { label: "Waiting for people", tone: "warn" },
  APPROVED: { label: "Approved", tone: "ok" },
  REJECTED: { label: "Rejected", tone: "danger" },
  VOIDED: { label: "Voided", tone: "neutral" },
  SCHEDULED: { label: "In a payment", tone: "brand" },
  PAID: { label: "Paid", tone: "ok" },
};

export const ORDER_STATUS: Record<AP.OrderStatus, { label: string; tone: Tone }> = {
  REQUESTED: { label: "Asked for", tone: "info" },
  APPROVED: { label: "Approved", tone: "ok" },
  REJECTED: { label: "Rejected", tone: "danger" },
  ORDERED: { label: "Ordered", tone: "brand" },
  PARTLY_RECEIVED: { label: "Partly received", tone: "warn" },
  RECEIVED: { label: "Received", tone: "ok" },
  CLOSED: { label: "Closed", tone: "neutral" },
  CANCELLED: { label: "Cancelled", tone: "neutral" },
};

export const BATCH_STATUS: Record<AP.BatchStatus, { label: string; tone: Tone }> = {
  DRAFT: { label: "Waiting for release", tone: "warn" },
  RELEASED: { label: "Released", tone: "brand" },
  EXPORTED: { label: "Sent to the bank file", tone: "info" },
  PAID: { label: "Paid", tone: "ok" },
  CANCELLED: { label: "Cancelled", tone: "neutral" },
};

export function checkTone(s: AP.Severity): Tone {
  return s === "BLOCK" ? "danger" : s === "PEOPLE" ? "warn" : "info";
}

/** The bills a person should look at first: waiting for people, new, then on hold. */
export function needsDecision(b: AP.Bill): boolean {
  return b.status === "AWAITING_APPROVAL" || b.status === "PENDING" || b.status === "ON_HOLD";
}

/** "1,200.50 EUR" in the reader's locale, without changing the amount the cell holds. */
export function money(amount: string | null | undefined, currency: string): string {
  if (amount === null || amount === undefined || amount === "") return "—";
  const n = Number(amount);
  if (!Number.isFinite(n)) return `${amount} ${currency}`;
  return `${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency}`;
}

const AMOUNT = /^\d{1,12}(\.\d{1,2})?$/;
const CURRENCY = /^[A-Z]{3}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** "1,200.5" -> "1200.50"; anything that is not an amount is returned as typed, for the problem to be named. */
export function cleanAmount(raw: string): string {
  const v = raw.trim().replace(/,/g, "");
  return AMOUNT.test(v) ? Number(v).toFixed(2) : raw.trim();
}

export type BillForm = {
  vendor: string;
  reference: string;
  amount: string;
  currency: string;
  supplier_id: string;
  description: string;
  issue_date: string;
  due_date: string;
  subtotal: string;
  tax_amount: string;
  po_id: string;
  document_id: string;
};

export const EMPTY_BILL: BillForm = {
  vendor: "", reference: "", amount: "", currency: "", supplier_id: "", description: "", issue_date: "", due_date: "", subtotal: "", tax_amount: "", po_id: "",
  document_id: "",
};

export function billProblems(f: BillForm): string[] {
  const out: string[] = [];
  if (!f.vendor.trim() && !f.supplier_id) out.push("Pick the supplier or type the vendor's name.");
  if (!f.reference.trim()) out.push("Type the bill's number as the supplier wrote it.");
  if (!AMOUNT.test(cleanAmount(f.amount)) || Number(cleanAmount(f.amount)) <= 0) out.push("The amount is a number above zero, like 1200.50.");
  if (!CURRENCY.test(f.currency.trim().toUpperCase())) out.push("The currency is three letters, like EUR or INR.");
  for (const [k, label] of [["subtotal", "subtotal"], ["tax_amount", "tax"]] as const) {
    if (f[k].trim() && !AMOUNT.test(cleanAmount(f[k]))) out.push(`The ${label} is a number, like 1000.00.`);
  }
  if (f.subtotal.trim() && f.tax_amount.trim() && AMOUNT.test(cleanAmount(f.amount))) {
    const sum = Number(cleanAmount(f.subtotal)) + Number(cleanAmount(f.tax_amount));
    if (Math.abs(sum - Number(cleanAmount(f.amount))) > 0.005) out.push("The subtotal and tax do not add up to the amount.");
  }
  for (const [k, label] of [["issue_date", "bill date"], ["due_date", "due date"]] as const) {
    if (f[k] && !DATE.test(f[k])) out.push(`The ${label} is not a date.`);
  }
  if (f.issue_date && f.due_date && DATE.test(f.issue_date) && DATE.test(f.due_date) && f.due_date < f.issue_date) out.push("The due date is before the bill date.");
  return out;
}

export function billBody(f: BillForm): AP.BillIn {
  const opt = (v: string) => (v.trim() ? v.trim() : null);
  return {
    vendor: f.vendor.trim(),
    reference: f.reference.trim(),
    amount: cleanAmount(f.amount),
    currency: f.currency.trim().toUpperCase(),
    supplier_id: opt(f.supplier_id),
    description: opt(f.description),
    issue_date: opt(f.issue_date),
    due_date: opt(f.due_date),
    subtotal: f.subtotal.trim() ? cleanAmount(f.subtotal) : null,
    tax_amount: f.tax_amount.trim() ? cleanAmount(f.tax_amount) : null,
    po_id: opt(f.po_id),
    document_id: opt(f.document_id),
  };
}

/** Fill a bill form from what the reader found on an uploaded bill; what a person already typed is kept. */
export function fillFromUpload(f: BillForm, up: AP.UploadedBill, suppliers: AP.Supplier[], fallbackCurrency: string): BillForm {
  const s = up.suggested;
  const keep = (mine: string, found: string | undefined) => (mine.trim() ? mine : (found ?? ""));
  const vendor = keep(f.vendor, s.vendor);
  const match = f.supplier_id || supplierByName(suppliers, vendor)?.supplier_id || "";
  return {
    ...f,
    vendor,
    supplier_id: match,
    reference: keep(f.reference, s.reference),
    amount: keep(f.amount, s.amount),
    currency: keep(f.currency, s.currency) || fallbackCurrency,
    issue_date: keep(f.issue_date, s.issue_date),
    due_date: keep(f.due_date, s.due_date),
    subtotal: keep(f.subtotal, s.subtotal),
    tax_amount: keep(f.tax_amount, s.tax_amount),
    document_id: up.document_id,
  };
}

const SUFFIXES = new Set([
  "ltd", "limited", "llc", "llp", "inc", "incorporated", "corp", "corporation", "co", "company", "plc", "pvt", "private", "gmbh", "ag",
  "sa", "sas", "sarl", "bv", "nv", "pty", "pte", "srl", "spa", "oy", "ab", "as", "kk", "the",
]);

/** The same rule as the cell's supplier key: case, punctuation and company suffixes ignored ("ACME Ltd." is "Acme Limited"). */
export function nameKey(name: string): string {
  const words = name.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").split(" ").filter(Boolean);
  const kept = words.filter((w) => !SUFFIXES.has(w));
  return (kept.length ? kept : words).join(" ");
}

export function supplierByName(suppliers: AP.Supplier[], name: string): AP.Supplier | undefined {
  const k = nameKey(name);
  return k ? suppliers.find((s) => nameKey(s.name) === k) : undefined;
}

/** Why the signed-in person cannot approve this bill, before they try (the cell checks it again). */
export function approveBlocker(b: AP.Bill, me: string | undefined): string | null {
  if (!["PENDING", "AWAITING_APPROVAL"].includes(b.status)) return "This bill is not waiting for a decision.";
  if (b.checks.some((c) => c.severity === "BLOCK")) return "A check blocks every approval. Fix it, or reject the bill.";
  if (me && b.created_by === me) return "You added this bill, so someone else approves it.";
  if (me && (b.approvals ?? []).some((a) => a.approver === me)) return "You already approved it. A second, different person approves it now.";
  return null;
}

export function approvalsLeft(b: AP.Bill): number {
  return Math.max(0, b.approvals_needed - (b.approvals ?? []).length);
}

export type BankForm = { account_name: string; country: string; iban: string; bic: string; account_number: string; bank_code: string };
export const EMPTY_BANK: BankForm = { account_name: "", country: "", iban: "", bic: "", account_number: "", bank_code: "" };

/** Which fields a country's bank details use: an IBAN in IBAN countries, otherwise an account number and the local bank code. */
export function bankKind(country: string): { iban: boolean; codeLabel: string | null } {
  const c = country.trim().toUpperCase();
  if (c === "IN") return { iban: false, codeLabel: "IFSC" };
  if (c === "US") return { iban: false, codeLabel: "ABA routing number" };
  if (c === "AU") return { iban: false, codeLabel: "BSB" };
  if (["CA", "SG", "JP", "CN", "HK", "NZ", "ZA", "MY", "PH", "ID", "TH", "KR", "MX", "BR"].includes(c)) return { iban: false, codeLabel: "Bank code" };
  return { iban: true, codeLabel: null };
}

export function bankProblems(f: BankForm): string[] {
  const out: string[] = [];
  if (!f.account_name.trim()) out.push("Type the account holder's name as the bank has it.");
  if (!/^[A-Za-z]{2}$/.test(f.country.trim())) out.push("The bank's country is two letters, like DE or IN.");
  const kind = bankKind(f.country);
  if (kind.iban) {
    if (!f.iban.replace(/\s/g, "")) out.push("Type the IBAN.");
    if (f.bic.trim() && !/^[A-Za-z]{6}[A-Za-z0-9]{2}([A-Za-z0-9]{3})?$/.test(f.bic.trim())) out.push("The BIC is 8 or 11 letters and digits.");
  } else {
    if (!/^\d{4,34}$/.test(f.account_number.replace(/[\s-]/g, ""))) out.push("Type the account number (digits only).");
    if (!f.bank_code.trim()) out.push(`Type the ${kind.codeLabel ?? "bank code"}.`);
  }
  return out;
}

export function bankBody(f: BankForm): AP.BankIn {
  const kind = bankKind(f.country);
  const country = f.country.trim().toUpperCase();
  return kind.iban
    ? { account_name: f.account_name.trim(), country, iban: f.iban.replace(/\s/g, "").toUpperCase(), ...(f.bic.trim() ? { bic: f.bic.trim().toUpperCase() } : {}) }
    : { account_name: f.account_name.trim(), country, account_number: f.account_number.replace(/[\s-]/g, ""), bank_code: f.bank_code.trim().toUpperCase() };
}

/** The ways a person can have checked a supplier. One tap picks one; the detail is optional. */
export const VERIFY_CHOICES = ["Company register entry", "Tax registration", "Signed contract", "Called the supplier"] as const;

/** What is kept with the supplier as "what was checked": the choice, then the detail if there is one. */
export function verifyReference(choice: string, detail: string): string {
  const d = detail.trim();
  return d ? `${choice}: ${d}` : choice;
}

/** True once any bank field beyond the pre-filled holder name and country has been typed, so an untouched optional section sends nothing. */
export function bankTouched(f: BankForm): boolean {
  return Boolean(f.iban.trim() || f.bic.trim() || f.account_number.trim() || f.bank_code.trim());
}

/** A bill picked for a payment batch must be approved, and every bill in one batch has one currency. */
export function batchPickProblem(bills: AP.Bill[]): string | null {
  if (bills.length === 0) return "Pick at least one approved bill.";
  if (bills.some((b) => b.status !== "APPROVED")) return "Only approved bills are paid.";
  if (new Set(bills.map((b) => b.currency)).size > 1) return "One payment batch holds one currency. Pick bills in the same currency.";
  return null;
}

export function sumAmounts(amounts: string[]): string {
  const cents = amounts.reduce((acc, a) => acc + Math.round(Number(a) * 100), 0);
  return (cents / 100).toFixed(2);
}

/** Why the signed-in person cannot release this batch (the cell checks again). */
export function releaseBlocker(b: AP.BatchDetail, me: string | undefined, approversOf: (billId: string) => string[]): string | null {
  if (b.status !== "DRAFT") return "Only a batch waiting for release is released.";
  if (me && b.prepared_by === me) return "You prepared this batch, so someone else releases it.";
  if (me && b.items.some((i) => i.live && approversOf(i.bill_id).includes(me))) return "You approved a bill in this batch, so someone else releases it.";
  if (b.items.some((i) => i.live && i.bank_changed)) return "A supplier's bank details changed after this batch was prepared. Cancel it and prepare a new one.";
  return null;
}

/** A file as base64 for the upload call, without the "data:...;base64," prefix. */
export async function toBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
export function uploadProblem(file: { name: string; size: number; type: string }): string | null {
  if (file.size > MAX_UPLOAD_BYTES) return "The file is larger than 10 MB.";
  if (!/\.(pdf|png|jpe?g)$/i.test(file.name) && !["application/pdf", "image/png", "image/jpeg"].includes(file.type)) return "Upload a PDF, PNG or JPEG of the bill.";
  return null;
}

/** A downloaded file saved under a name the person recognises. */
export function saveBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** CR-191: the message after a bill is added, saying what the bill agent did when the company runs it as soon as a bill is ready. */
export function addedMessage(b: Pick<AP.Bill, "agent_run">, prefix = "Bill added"): string {
  const r = b.agent_run;
  if (!r) return prefix;
  if (r.ran && r.approved) return `${prefix}. The bill agent approved it.`;
  if (r.ran && r.sent_to_people) return `${prefix}. The bill agent sent it to people: open it to see why.`;
  if (r.ran) return `${prefix}. The bill agent looked at it.`;
  return `${prefix}. The bill agent did not run: ${runReasonText(r.reason ?? "")} The bill waits for Run bill agent.`;
}

/** Why the bill agent could not look at a bill, in words a finance person can act on. The cell sends codes; an unknown code is shown as it is. */
const RUN_REASON: Record<string, string> = {
  POLICY_UNAVAILABLE:
    "the agent has no approved governance policy, or the company has no agent baseline. Set both under Agents & Mandates, Governance, before the agent can work.",
  SCOPE_NOT_APPROVED: "the agent's governance policy does not cover approving bills. Ask for that permission under Agents & Mandates, Governance.",
  SCOPE_PROHIBITED: "the platform does not allow this agent to approve bills.",
  REGION_DENIED: "the agent's governance policy does not cover this region.",
  APPROVAL_REQUIRED: "a change to the agent's permissions is waiting for its signers.",
  EMERGENCY_FROZEN: "agents are stopped by an emergency stop.",
  AGENT_INACTIVE: "the agent is not active.",
  AGENT_NOT_ACTIVE: "the agent is not active.",
  SPONSOR_INVALID: "the agent has no active sponsor.",
  RUNTIME_PROOF_MISSING: "the agent has no live key or workload proof. Check its API key is still bound and in date.",
  ENTITLEMENT_DENIED: "the company's plan does not include agents.",
  BUDGET_EXCEEDED: "the agent's budget is used up.",
  USAGE_LIMIT: "the agent has reached its run limit for now.",
  TENANT_SCOPE_DENIED: "the agent belongs to another company.",
  MANDATE_REQUIRED: "the bill agent has no mandate. Choose one in Settings.",
  MANDATE_MISSING: "the mandate chosen in Settings no longer exists. Choose another.",
  MANDATE_NOT_ACTIVE: "the mandate chosen in Settings is not active. Choose an active one.",
  MANDATE_SCOPE_EXCEEDED: "the mandate does not cover this bill (it must name invoice.approve and invoice:* or this bill).",
  MANDATE_TOOL_NOT_ALLOWED: "the mandate does not name the invoices.approve tool.",
  POLICY_DENIED: "the company's access policy refused it.",
  HUMAN_APPROVAL_REQUIRED: "a person must approve this tool call first.",
  BILL_NOT_WAITING: "the bill was already decided.",
  STEP_UP_REQUIRED: "it needs a fresh passkey check from the person who started it.",
  TOOL_RUN_MANDATE_REQUIRED: "the bill agent has no mandate. Choose one in Settings.",
};

export function runReasonText(code: string): string {
  return RUN_REASON[code] ?? (code ? `the platform refused it (${code}).` : "the reason was not given.");
}

/** The line shown after Run bill agent: what it did, then each distinct reason it could not run, once. */
export function agentRunSummary(r: Pick<AP.BillAgentResult, "runs" | "approved" | "sent_to_people" | "not_run">): string {
  if (r.runs.length === 0) return "No bill was waiting.";
  const head = `Approved ${r.approved}, sent ${r.sent_to_people} to people`;
  if (!r.not_run) return `${head}.`;
  const reasons = [...new Set(r.runs.flatMap((x) => (x.error ? (x.codes?.length ? x.codes : [x.error]) : [])))];
  const why = reasons.map((c) => runReasonText(c)).map((t) => t.charAt(0).toUpperCase() + t.slice(1));
  return `${head}, could not look at ${r.not_run}. ${why.join(" ")}`;
}

/** A calendar date (a bill date, a due date, a pay-on day) shown as the date written, never shifted by the viewer's time zone. */
export function calendarDate(value: string, locale?: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!m) return value;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.toLocaleDateString(locale, { dateStyle: "medium", timeZone: "UTC" });
}

/** What still stops the bill agent working, before anyone presses Run: agent governance needs a company baseline and an ACTIVE policy for
 * the agent. `null` when nothing is known to be missing (or the screen may not read governance): the cell still decides at every call. */
export function governanceGap(g: { mode?: "off" | "shadow" | "enforce"; baselineConfigured?: boolean; policyStates?: string[] }): string | null {
  if (g.mode === "off") return null;
  const missing: string[] = [];
  if (g.baselineConfigured === false) missing.push("the company has no agent baseline (Agents & Mandates, Governance, Company baseline)");
  if (g.policyStates && !g.policyStates.includes("ACTIVE")) {
    missing.push(
      g.policyStates.includes("PENDING_APPROVAL")
        ? "the agent's governance policy is waiting for its signers (Agents & Mandates, Governance, Approvals)"
        : "the agent has no approved governance policy (open the agent under Agents & Mandates, Governance, Permissions)",
    );
  }
  if (missing.length === 0) return null;
  const tail = g.mode === "shadow" ? " Governance is in shadow mode, so runs go ahead and the gap is only recorded." : " Until then every run is refused.";
  return `This agent cannot approve bills yet: ${missing.join("; and ")}.${tail}`;
}
