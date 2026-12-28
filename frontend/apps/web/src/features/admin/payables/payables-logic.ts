import type { GovDelegate, GovLease, GovLeaseInput, GovPolicy, GovRequest, GovSlot, Payables as AP } from "@zoiko/api-client";

import { slotLabel } from "../agents/governance/logic";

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

/** One agent that approves something in Bills & Payments: the tool it holds, what the gateway is asked with and the words for it. */
export type AgentJob = { tool: string; kind: string; purpose: string; doing: string; choose: string; lastTitle: string; lastText: (autoRun: boolean) => string };
export const BILL_JOB: AgentJob = {
  tool: "invoices.approve", kind: "invoice", purpose: "bill-agent", doing: "approving bills", choose: "Choose both above, then press Save bill agent.",
  lastTitle: "Add a bill",
  lastText: (autoRun) => (autoRun ? "Add it on the Bills tab. The agent looks at it by itself." : "Add it on the Bills tab, then press Run bill agent."),
};
export const PURCHASE_JOB: AgentJob = {
  tool: "purchases.approve", kind: "purchase", purpose: "purchase-agent", doing: "approving purchases",
  choose: "Choose both above, type the limit, then press Save purchase agent.",
  lastTitle: "Ask for a purchase",
  lastText: () => "Ask on the Purchase orders tab. The agent answers at once.",
};

/** The permission the bill agent needs, exactly as the gateway asks for it: nobody has to type a resource kind or a purpose. Thirty days, in the
 * company's region. Whatever the live version already allows is kept, so asking again (to renew) never takes anything away. */
export function billAgentPolicy(region: string, now: number, live?: GovPolicy, job: AgentJob = BILL_JOB) {
  const mine = (l: GovLease) => l.tool_id === job.tool && l.resource_kind === job.kind && l.purpose === job.purpose;
  const kept = (live?.grants ?? [])
    .filter((l) => !mine(l) && Date.parse(l.valid_until) > now)
    .map((l) => ({ tool_id: l.tool_id, resource_kind: l.resource_kind, resource_selector: l.resource_selector, purpose: l.purpose, region: l.region, data_class: l.data_class as GovLeaseInput["data_class"], valid_until: l.valid_until }));
  return {
    leases: [...kept, { tool_id: job.tool, resource_kind: job.kind, resource_selector: `${job.kind}:`, purpose: job.purpose, region, valid_until: new Date(now + 30 * 86_400_000).toISOString() }],
    ...(live ? { quotas: live.quotas } : {}),
    region,
    ai_enabled: live?.ai_enabled ?? false,
    risk_tier: live?.risk_tier ?? ("LOW" as const),
  };
}

export type BillAgentStep = {
  id: "agent" | "baseline" | "signers" | "ask" | "approve" | "bill";
  title: string;
  text: string;
  state: "done" | "next" | "later";
  action?: "ask" | { href: string; label: string };
};

/** How long before the permission ends people are warned: long enough for two signers to see it. */
export const RENEW_DAYS = 7;

/** The bill agent's permission in the live version, if it has ever had one: when it ends, and whether that has passed or is close. */
export function billAgentPermission(versions: GovPolicy[], now: number, job: AgentJob = BILL_JOB): { until: string; ended: boolean; soon: boolean } | null {
  const ends = (versions.find((v) => v.state === "ACTIVE")?.grants ?? [])
    .filter((l) => l.tool_id === job.tool && l.resource_kind === job.kind && l.purpose === job.purpose)
    .map((l) => l.valid_until)
    .sort((a, b) => Date.parse(b) - Date.parse(a))[0];
  if (!ends) return null;
  const left = Date.parse(ends) - now;
  return { until: calendarDate(ends.slice(0, 10)), ended: left <= 0, soon: left <= RENEW_DAYS * 86_400_000 };
}

const APPROVALS = { href: "/admin/agents/governance/approvals", label: "Open Approvals" };

/** Everything between choosing an agent and it approving its first bill, in order: what is done, what comes next and who does it.
 * `governance: null` means it is switched off or this person may not read it (the cell still decides every call); `delegates: null`
 * means the list of signers could not be read. Exactly the first unfinished step is "next". */
export function billAgentSteps(g: {
  saved: boolean;
  autoRun: boolean;
  now: number;
  job?: AgentJob;
  governance: null | {
    baseline: { configured: boolean; allowed_tools?: string[]; allowed_regions?: string[] };
    delegates: GovDelegate[] | null;
    versions: GovPolicy[];
    requests: GovRequest[];
  };
}): BillAgentStep[] {
  const job = g.job ?? BILL_JOB;
  const steps: (Omit<BillAgentStep, "state"> & { done: boolean })[] = [
    { id: "agent", title: "Choose the agent and mandate", done: g.saved, text: g.saved ? "Saved." : job.choose },
  ];
  const gov = g.governance;
  if (gov) {
    const b = gov.baseline;
    const allows = Boolean(b.configured && b.allowed_tools?.includes(job.tool) && b.allowed_regions?.length);
    steps.push({
      id: "baseline",
      title: "Set the company limits",
      done: allows,
      text: allows ? `The company baseline allows ${job.doing}.` : `An admin sets the company baseline, allowing ${job.tool} in your region.`,
      action: { href: "/admin/agents/governance", label: "Open Governance" },
    });

    if (gov.delegates) {
      const holders = (slot: GovSlot) => gov.delegates!.filter((d) => d.slot === slot).map((d) => d.principal_id);
      const two = holders("SECURITY").some((s) => holders("AUTHORITY").some((a) => a !== s));
      steps.push({
        id: "signers",
        title: "Name two signers",
        done: two,
        text: two ? "Security and Authority signers are named." : "Two different people are needed: one for Security and one for Authority.",
        action: { href: "/admin/agents/governance/signers", label: "Open Signers" },
      });
    }

    const permission = billAgentPermission(gov.versions, g.now, job);
    const live = permission && !permission.ended ? permission : null;
    const renew = Boolean(live?.soon); // still working, but it ends within days: ask again now
    // a version can still read PENDING_APPROVAL after its request ran out or was refused: only an open request counts as waiting
    const open = gov.versions.some((v) => v.state === "PENDING_APPROVAL")
      ? gov.requests.find((r) => r.subject !== "BUDGET" && r.subject !== "RESTORE" && !r.expired && (r.state === "PENDING" || r.state === "APPROVED"))
      : undefined;
    const asked = Boolean(open || (live && !renew));
    let askText = `One press. It asks only for ${job.doing}, for 30 days.`;
    if (asked) askText = "Asked.";
    else if (renew) askText = `The permission ends on ${live!.until}. Renew it now: the agent keeps working while it is approved.`;
    steps.push({
      id: "ask",
      title: renew ? "Renew the permission" : "Ask for permission",
      done: asked,
      text: askText,
      action: allows ? "ask" : undefined,
    });

    let text = "Two people approve it. It goes live by itself after the second approval.";
    if (live && !open && !renew) text = `Permission is live until ${live.until}.`;
    else if (open?.state === "APPROVED") text = "Both have signed. Open Approvals and make the version live.";
    else if (open) {
      const signed = open.required_slots.length - open.open_slots.length;
      const waiting = open.open_slots.map(slotLabel).join(" and ");
      const who = open.can_review ? "You can approve now." : "Someone else needs to approve.";
      text = `${signed} of ${open.required_slots.length} signed. Still needed: ${waiting}. ${who} The request ends on ${calendarDate(open.expires_at.slice(0, 10))}.`;
    }
    steps.push({ id: "approve", title: "Approve it", done: Boolean(live && !open && !renew), text, action: open ? APPROVALS : undefined });
  }
  steps.push({
    id: "bill",
    title: job.lastTitle,
    done: false,
    text: job.lastText(g.autoRun),
  });

  const next = steps.findIndex((s) => !s.done);
  return steps.map(({ done, ...s }, i) => ({ ...s, state: done ? "done" : i === next ? "next" : "later" }));
}

export type Tab = "bills" | "suppliers" | "orders" | "settings";
export const ALL_TABS: Tab[] = ["bills", "suppliers", "orders", "settings"];

/** What the person's own grants cover: `null` when one covers every action, else the actions. */
export function heldActions(grants: ReadonlyArray<{ actions: string[] | null }> | undefined): string[] | null {
  const list = grants ?? [];
  if (list.some((g) => g.actions === null)) return null;
  return [...new Set(list.flatMap((g) => g.actions ?? []))];
}

const holds = (held: string[] | null, ...any: string[]) => held === null || any.some((a) => held.includes(a));

/** The tabs a person sees. Someone who can read payables sees them all; someone given only approval rights sees only what they approve: bills or purchase orders, and no suppliers or settings. */
export function visibleTabs(held: string[] | null): Tab[] {
  if (holds(held, "payables.read")) return ALL_TABS;
  const tabs: Tab[] = [];
  if (holds(held, "invoice.approve", "payment.release")) tabs.push("bills");
  if (holds(held, "purchase.approve")) tabs.push("orders");
  return tabs;
}

/** The buttons a person is offered on each tab: only what they could do. */
export function offered(held: string[] | null) {
  return {
    addBill: holds(held, "payables.bill.create"),
    runAgent: holds(held, "payables.bill.manage"),
    askPurchase: holds(held, "purchase.manage"),
    prepareBatch: holds(held, "payment.prepare"),
  };
}


/** The newest audit verdict in an item's history, if it was ever checked. */
export function auditVerdict(history: ReadonlyArray<{ event: string; reason?: string | null; at: string }>): { passed: boolean; text: string } | null {
  const last = [...history].reverse().find((e) => e.event === "AUDIT_PASSED" || e.event === "AUDIT_FLAGGED");
  return last ? { passed: last.event === "AUDIT_PASSED", text: last.reason ?? "" } : null;
}
