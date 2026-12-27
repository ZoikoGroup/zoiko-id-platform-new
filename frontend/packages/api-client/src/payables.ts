/** Accounts payable (CR-190): bills, suppliers, purchase orders and payment batches. Response shapes of /v1/machine/payables/*.
 * Amounts are decimal strings ("1200.50"), dates ISO strings. Bank details are only ever masked ("•••• 3000"). Nothing here moves money. */

export type BillStatus = "DRAFT" | "PENDING" | "ON_HOLD" | "AWAITING_APPROVAL" | "APPROVED" | "REJECTED" | "VOIDED" | "SCHEDULED" | "PAID";
export type Severity = "INFO" | "PEOPLE" | "BLOCK";
/** One check on a bill: INFO is shown, PEOPLE means a person decides (an agent cannot), BLOCK stops every approval. */
export type Check = { code: string; severity: Severity; text: string };

export type Approval = { approver: string; round: number; decision_id: string | null; at: string };
export type HistoryEvent = {
  event: string;
  from_status: string | null;
  to_status: string | null;
  actor: string | null;
  actor_type: "HUMAN" | "AGENT" | "SYSTEM" | string;
  action_id: string | null;
  reason: string | null;
  data: Record<string, unknown>;
  at: string;
};

export type Bill = {
  bill_id: string;
  vendor: string;
  reference: string;
  amount: string;
  currency: string;
  status: BillStatus;
  created_by: string;
  created_at: string;
  approved_by: string | null;
  approved_on_behalf_of: string | null;
  approved_action_id: string | null;
  approved_at: string | null;
  approved_by_type: "HUMAN" | "AGENT" | null;
  supplier_id: string | null;
  supplier_name: string | null;
  supplier_status: "ACTIVE" | "BLOCKED" | null;
  supplier_verified: boolean | null;
  description: string | null;
  issue_date: string | null;
  due_date: string | null;
  subtotal: string | null;
  tax_amount: string | null;
  cost_centre: string | null;
  po_id: string | null;
  po_number: string | null;
  document_id: string | null;
  source: "MANUAL" | "UPLOAD" | "API" | string;
  checks: Check[];
  approvals_needed: number;
  approval_round: number;
  held_from: string | null;
  hold_reason: string | null;
  recommended_by: string | null;
  recommended_action_id: string | null;
  recommended_at: string | null;
  closed_by: string | null;
  closed_at: string | null;
  close_reason: string | null;
  version: number;
  updated_at: string | null;
  /** People's approvals in the current round. */
  approvals?: Approval[];
  /** CR-191: present after adding or correcting a bill when the company runs its bill agent as soon as a bill is ready. */
  agent_run?: BillAutoRun;
};
/** What the bill agent did when it looked at a bill the moment it was ready. `ran` false says why it did not (the bill then waits as before). */
export type BillAutoRun = { ran: boolean; approved?: boolean; sent_to_people?: boolean; run_id?: string; reason?: string; codes?: string[] };
export type BillDetail = Bill & { approvals: Approval[]; history: HistoryEvent[]; all_approvals: Approval[] };

export type BillIn = {
  vendor: string;
  reference: string;
  amount: string;
  currency: string;
  supplier_id?: string | null;
  description?: string | null;
  issue_date?: string | null;
  due_date?: string | null;
  subtotal?: string | null;
  tax_amount?: string | null;
  cost_centre?: string | null;
  po_id?: string | null;
  document_id?: string | null;
};
export type BillAction = "hold" | "release" | "reject" | "void" | "reopen" | "recheck";

/** What the reader found on an uploaded bill: a draft for a person to confirm, never a decision. */
export type UploadedBill = {
  document_id: string;
  file_name: string;
  content_type: string;
  size_bytes: number;
  sha256: string;
  ocr_engine: string | null;
  ocr_available: boolean;
  suggested: Partial<Record<"reference" | "issue_date" | "due_date" | "amount" | "subtotal" | "tax_amount" | "currency" | "vendor", string>> & { ocr_error?: boolean };
  read_fields: string[];
  duplicate: boolean;
  uploaded_at: string;
  /** CR-191: the bill made from this upload at once, when the company allows it and the reader found the supplier, reference, amount and currency. */
  bill?: Bill;
};

export type Supplier = {
  supplier_id: string;
  name: string;
  country: string | null;
  registration_number: string | null;
  tax_id: string | null;
  email: string | null;
  status: "ACTIVE" | "BLOCKED";
  block_reason: string | null;
  verified: boolean;
  verification_ref: string | null;
  verified_by: string | null;
  verified_at: string | null;
  bank_masked: string | null;
  has_bank: boolean;
  bank_country: string | null;
  bank_confirmed_at: string | null;
  bank_hold_until: string | null;
  created_by: string;
  created_at: string;
  updated_at: string | null;
  version: number;
};
export type BankChange = {
  change_id: string;
  supplier_id: string;
  status: "REQUESTED" | "CONFIRMED" | "REJECTED" | "CANCELLED";
  new_masked: string;
  new_country: string;
  reason: string;
  requested_by: string;
  requested_at: string;
  decided_by: string | null;
  decided_at: string | null;
  decision_reason: string | null;
};
export type SupplierDetail = Supplier & { bank_shared_with: number; bank_changes: BankChange[]; bills: Bill[] };
export type SupplierIn = { name: string; country?: string | null; registration_number?: string | null; tax_id?: string | null; email?: string | null };
/** Bank details as typed: an IBAN (with a BIC), or an account number with the country's bank code (IFSC, sort code, ABA routing, BSB). */
export type BankIn = {
  account_name: string;
  country: string;
  iban?: string;
  bic?: string;
  account_number?: string;
  bank_code?: string;
};
export type BankChangeRequested = { change_id: string; status: "REQUESTED"; new_masked: string; shared_with: number };

export type OrderStatus = "REQUESTED" | "APPROVED" | "REJECTED" | "ORDERED" | "PARTLY_RECEIVED" | "RECEIVED" | "CLOSED" | "CANCELLED";
export type Order = {
  request_id: string;
  vendor: string;
  description: string;
  amount: string;
  currency: string;
  status: OrderStatus;
  requested_by: string;
  requested_by_type: "HUMAN" | "AGENT";
  on_behalf_of: string | null;
  mandate_id: string | null;
  action_id: string | null;
  created_at: string;
  supplier_id: string | null;
  po_number: string | null;
  received_amount: string;
  approved_by: string | null;
  approved_at: string | null;
  decided_reason: string | null;
  ordered_at: string | null;
  closed_at: string | null;
  version: number;
  updated_at: string | null;
};
/** What the purchase agent did with a request just asked for (only on the answer to asking). `reason` is set when it could not run. */
export type PurchaseAgentRun = { ran: boolean; approved?: boolean; checks?: string[]; reason?: string; codes?: string[]; run_id?: string };
export type OrderDetail = Order & { history: HistoryEvent[]; billed: string; agent_run?: PurchaseAgentRun };
export type OrderIn = { supplier_id?: string | null; vendor?: string; description: string; amount: string; currency: string };
/** What was read from a supplier's quotation to fill in a purchase request. Nothing is kept. */
export type ReadQuote = { suggested: Partial<Record<"vendor" | "description" | "amount" | "currency", string>>; read_fields: string[]; ocr_available: boolean };
/** "Check this": the audit agent's verdict, or why it did not run. */
export type AuditVerdict = { ran: boolean; passed?: boolean; checks?: string[]; records?: number; reason?: string };
export type OrderAction = "approve" | "reject" | "order" | "receive" | "close" | "cancel";

export type BatchStatus = "DRAFT" | "RELEASED" | "EXPORTED" | "PAID" | "CANCELLED";
export type Batch = {
  batch_id: string;
  status: BatchStatus;
  currency: string;
  total: string;
  bill_count: number;
  pay_on: string | null;
  prepared_by: string;
  prepared_by_type: "HUMAN" | "AGENT";
  prepared_action_id: string | null;
  prepared_at: string;
  released_by: string | null;
  released_at: string | null;
  exported_format: "PAIN001" | "CSV" | null;
  exported_by: string | null;
  exported_at: string | null;
  paid_by: string | null;
  paid_at: string | null;
  bank_reference: string | null;
  cancelled_by: string | null;
  cancelled_at: string | null;
  cancel_reason: string | null;
  version: number;
};
export type BatchItem = {
  bill_id: string;
  reference: string;
  supplier_id: string;
  supplier_name: string;
  amount: string;
  currency: string;
  bank_masked: string | null;
  /** The supplier's bank details changed after the batch was prepared: it cannot be released. */
  bank_changed: boolean;
  bill_status: BillStatus;
  live: boolean;
};
export type BatchDetail = Batch & { items: BatchItem[] };
export type BatchIn = { bill_ids?: string[]; currency?: string; supplier_id?: string; due_by?: string; pay_on?: string };

export type AutoRun = { agent_id: string; mandate_id: string; represented_principal_id: string; enabled_by: string | null };
export type Policy = {
  currency: string;
  agent_limit: string;
  two_person_limit: string;
  duplicate_window_days: number;
  match_tolerance_pct: string;
  bank_hold_hours: number;
  auto_run: AutoRun | null;
  /** The audit agent: it checks a bill or purchase after it is approved. */
  audit_run: { agent_id: string; enabled_by: string | null } | null;
  /** CR-208: the purchase agent and the most it approves on its own. */
  purchase_run: (AutoRun & { limit: string }) | null;
  /** CR-191: the bill agent looks at a bill as soon as a person adds or corrects it (needs `auto_run`). */
  auto_run_on_ready: boolean;
  /** CR-191: a clearly read upload of a known supplier becomes a bill without a second step. */
  add_read_bills: boolean;
  payer: { name: string; account: string } | null;
  /** True until someone saves the company's own policy: the platform's defaults are in force. */
  is_default: boolean;
  version: number;
  updated_by: string | null;
  updated_at: string | null;
};
export type PolicyIn = Partial<{
  currency: string;
  agent_limit: string;
  two_person_limit: string;
  duplicate_window_days: number;
  match_tolerance_pct: string;
  bank_hold_hours: number;
  auto_run: { agent_id: string; mandate_id: string; represented_principal_id: string } | null;
  audit_run: { agent_id: string } | null;
  purchase_run: { agent_id: string; mandate_id: string; represented_principal_id: string; limit: string } | null;
  auto_run_on_ready: boolean;
  add_read_bills: boolean;
  version: number;
}>;

/** One bill's run when a person starts the company's bill agent on the waiting bills. */
export type BillAgentRun = {
  bill_id: string;
  run_id?: string;
  outcome?: "EXECUTED" | "FAILED";
  sent_to_people?: boolean;
  /** Set when the bill was not run: BILL_NOT_WAITING, ARGUMENT_INVALID, TOOL_RUN_DENIED or a tool error code. */
  error?: string;
  codes?: string[];
};
export type BillAgentResult = { agent_id: string; runs: BillAgentRun[]; approved: number; sent_to_people: number; not_run: number };
