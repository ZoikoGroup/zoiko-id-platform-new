import type { Payables as AP } from "@zoiko/api-client";
import { describe, expect, it } from "vitest";

import {
  EMPTY_BANK,
  VERIFY_CHOICES,
  bankTouched,
  verifyReference,
  addedMessage,
  agentRunSummary,
  calendarDate,
  runReasonText,
  EMPTY_BILL,
  approveBlocker,
  bankBody,
  bankKind,
  bankProblems,
  batchPickProblem,
  billBody,
  billProblems,
  cleanAmount,
  fillFromUpload,
  nameKey,
  releaseBlocker,
  sumAmounts,
  uploadProblem,
} from "./payables-logic";

const bill = (over: Partial<AP.Bill> = {}): AP.Bill =>
  ({
    bill_id: "b1", vendor: "Northwind", reference: "NW-1", amount: "100.00", currency: "EUR", status: "AWAITING_APPROVAL", created_by: "alice",
    created_at: "2026-12-08T10:00:00Z", checks: [], approvals_needed: 1, approval_round: 1, approvals: [], version: 1,
    ...over,
  }) as AP.Bill; // fmt: the fields a screen reads

const supplier = (name: string, id: string): AP.Supplier => ({ supplier_id: id, name }) as AP.Supplier;

describe("bill form", () => {
  it("names each mistake in plain words", () => {
    const got = billProblems({ ...EMPTY_BILL, amount: "abc", currency: "eu", subtotal: "10", tax_amount: "5" });
    expect(got).toContain("Pick the supplier or type the vendor's name.");
    expect(got).toContain("The amount is a number above zero, like 1200.50.");
    expect(got).toContain("The currency is three letters, like EUR or INR.");
  });
  it("checks that the parts add up and the due date follows the bill date", () => {
    const f = { ...EMPTY_BILL, vendor: "A", reference: "1", amount: "330", currency: "usd", subtotal: "300", tax_amount: "20", issue_date: "2026-12-08", due_date: "2026-12-01" };
    expect(billProblems(f)).toEqual(["The subtotal and tax do not add up to the amount.", "The due date is before the bill date."]);
    expect(billProblems({ ...f, tax_amount: "30", due_date: "2027-01-07" })).toEqual([]);
  });
  it("sends clean amounts and leaves out what was not typed", () => {
    const body = billBody({ ...EMPTY_BILL, vendor: " Acme ", reference: "INV-1", amount: "1,200.5", currency: "eur" });
    expect(body).toMatchObject({ vendor: "Acme", amount: "1200.50", currency: "EUR", subtotal: null, due_date: null, supplier_id: null });
    expect(cleanAmount("12,000")).toBe("12000.00");
  });
});

describe("an uploaded bill", () => {
  const up = {
    document_id: "d1", suggested: { vendor: "ACME Limited", reference: "INV-9", amount: "330.00", currency: "USD", due_date: "2027-01-07" },
  } as unknown as AP.UploadedBill;
  it("fills what is empty, keeps what a person typed, and links the supplier written differently", () => {
    const got = fillFromUpload({ ...EMPTY_BILL, reference: "MINE-1" }, up, [supplier("Acme Ltd.", "s1")], "EUR");
    expect(got).toMatchObject({ vendor: "ACME Limited", supplier_id: "s1", reference: "MINE-1", amount: "330.00", currency: "USD", document_id: "d1" });
  });
  it("falls back to the company currency", () => {
    const bare = { document_id: "d2", suggested: {} } as unknown as AP.UploadedBill;
    expect(fillFromUpload(EMPTY_BILL, bare, [], "INR").currency).toBe("INR");
  });
  it("matches the cell's supplier key in any script", () => {
    expect(nameKey("The Acme Co")).toBe("acme");
    expect(nameKey("शर्मा ट्रेडर्स Pvt Ltd")).toBe("शर्मा ट्रेडर्स");
    expect(nameKey("Ltd")).toBe("ltd");
  });
  it("refuses files that are too large or not a bill", () => {
    expect(uploadProblem({ name: "a.pdf", size: 11 * 1024 * 1024, type: "application/pdf" })).toMatch(/10 MB/);
    expect(uploadProblem({ name: "a.docx", size: 10, type: "application/msword" })).toMatch(/PDF, PNG or JPEG/);
    expect(uploadProblem({ name: "scan.JPG", size: 10, type: "" })).toBeNull();
  });
});

describe("who may approve", () => {
  it("never the person who added the bill, never twice, never when blocked", () => {
    expect(approveBlocker(bill(), "alice")).toMatch(/You added this bill/);
    expect(approveBlocker(bill({ approvals: [{ approver: "bob", round: 1, decision_id: null, at: "" }] }), "bob")).toMatch(/already approved/);
    expect(approveBlocker(bill({ checks: [{ code: "SUPPLIER_BLOCKED", severity: "BLOCK", text: "" }] }), "bob")).toMatch(/blocks every approval/);
    expect(approveBlocker(bill({ status: "PAID" }), "bob")).toMatch(/not waiting/);
    expect(approveBlocker(bill(), "bob")).toBeNull();
  });
});

describe("bank details", () => {
  it("asks for an IBAN in IBAN countries and the local code elsewhere", () => {
    expect(bankKind("de")).toEqual({ iban: true, codeLabel: null });
    expect(bankKind("IN").codeLabel).toBe("IFSC");
    expect(bankProblems({ ...EMPTY_BANK, account_name: "Acme", country: "IN", account_number: "1234 5678 9012" })).toEqual(["Type the IFSC."]);
    expect(bankProblems({ ...EMPTY_BANK, account_name: "Acme", country: "DE", iban: "DE89", bic: "XX" })).toEqual(["The BIC is 8 or 11 letters and digits."]);
  });
  it("sends only the fields of the kind chosen", () => {
    expect(bankBody({ ...EMPTY_BANK, account_name: " Acme ", country: "de", iban: "de89 3704 0044 0532 0130 00", account_number: "999" })).toEqual({
      account_name: "Acme", country: "DE", iban: "DE89370400440532013000",
    });
    expect(bankBody({ ...EMPTY_BANK, account_name: "Acme", country: "IN", account_number: "1234-5678", bank_code: "hdfc0001234" })).toEqual({
      account_name: "Acme", country: "IN", account_number: "12345678", bank_code: "HDFC0001234",
    });
  });
});

describe("payment batches", () => {
  it("hold approved bills of one currency", () => {
    expect(batchPickProblem([])).toMatch(/at least one/);
    expect(batchPickProblem([bill({ status: "APPROVED" }), bill({ status: "APPROVED", currency: "USD" })])).toMatch(/one currency/);
    expect(batchPickProblem([bill({ status: "PENDING" })])).toMatch(/Only approved/);
    expect(batchPickProblem([bill({ status: "APPROVED" })])).toBeNull();
    expect(sumAmounts(["0.10", "0.20", "15000.00"])).toBe("15000.30");
  });
  it("are released by someone who neither prepared them nor approved a bill in them", () => {
    const b = {
      status: "DRAFT", prepared_by: "bob", items: [{ bill_id: "b1", live: true, bank_changed: false }],
    } as unknown as AP.BatchDetail;
    const approvers = () => ["carol"];
    expect(releaseBlocker(b, "bob", approvers)).toMatch(/You prepared/);
    expect(releaseBlocker(b, "carol", approvers)).toMatch(/You approved a bill/);
    expect(releaseBlocker(b, "alice", approvers)).toBeNull();
    expect(releaseBlocker({ ...b, items: [{ bill_id: "b1", live: true, bank_changed: true }] } as unknown as AP.BatchDetail, "alice", approvers)).toMatch(/bank details changed/);
  });
});

describe("added message (CR-191)", () => {
  it("says what the bill agent did", () => {
    expect(addedMessage({})).toBe("Bill added");
    expect(addedMessage({ agent_run: { ran: true, approved: true } })).toBe("Bill added. The bill agent approved it.");
    expect(addedMessage({ agent_run: { ran: true, approved: false, sent_to_people: true } })).toContain("sent it to people");
    expect(addedMessage({ agent_run: { ran: false, reason: "STEP_UP_REQUIRED" } }, "Bill added from the upload")).toBe(
      "Bill added from the upload. The bill agent did not run: it needs a fresh passkey check from the person who started it. The bill waits for Run bill agent.",
    );
  });
});

describe("why the bill agent could not run", () => {
  it("names the missing governance setup instead of a bare code", () => {
    const r = {
      runs: [
        { bill_id: "a", error: "TOOL_RUN_DENIED", codes: ["POLICY_UNAVAILABLE"] },
        { bill_id: "b", error: "TOOL_RUN_DENIED", codes: ["POLICY_UNAVAILABLE"] },
      ],
      approved: 0,
      sent_to_people: 0,
      not_run: 2,
    };
    const text = agentRunSummary(r);
    expect(text).toContain("could not look at 2");
    expect(text).toContain("governance policy");
    expect(text.match(/governance policy/g)?.length).toBe(1); // each reason once
    expect(text).not.toContain("TOOL_RUN_DENIED");
  });

  it("falls back to the error when no codes came, and shows an unknown code as it is", () => {
    expect(agentRunSummary({ runs: [{ bill_id: "a", error: "BILL_NOT_WAITING" }], approved: 0, sent_to_people: 0, not_run: 1 })).toContain("already decided");
    expect(runReasonText("SOMETHING_NEW")).toContain("SOMETHING_NEW");
    expect(agentRunSummary({ runs: [], approved: 0, sent_to_people: 0, not_run: 0 })).toBe("No bill was waiting.");
    expect(agentRunSummary({ runs: [{ bill_id: "a", outcome: "EXECUTED" }], approved: 1, sent_to_people: 0, not_run: 0 })).toBe("Approved 1, sent 0 to people.");
  });
});

describe("calendar dates", () => {
  it("shows the date written, with no time and no time-zone shift", () => {
    const text = calendarDate("2027-01-10", "en-GB");
    expect(text).toContain("2027");
    expect(text).toContain("10");
    expect(text).not.toMatch(/\d:\d\d/);
    expect(calendarDate("2026-12-01", "en-GB")).toContain("1");
    expect(calendarDate("not a date")).toBe("not a date");
  });
});

describe("easier supplier set-up", () => {
  it("keeps the choice, and the detail only when there is one", () => {
    expect(VERIFY_CHOICES.length).toBe(4);
    expect(verifyReference("Signed contract", "  ")).toBe("Signed contract");
    expect(verifyReference("Company register entry", " 09876543 ")).toBe("Company register entry: 09876543");
  });
  it("sends no bank details until an account is actually typed", () => {
    expect(bankTouched({ ...EMPTY_BANK, account_name: "Acme", country: "GB" })).toBe(false);
    expect(bankTouched({ ...EMPTY_BANK, iban: "GB29NWBK60161331926819" })).toBe(true);
  });
});

describe("what a person given only approval rights sees (CR-195)", () => {
  it("shows every tab to someone who can read payables, and to a grant that covers everything", async () => {
    const { ALL_TABS, visibleTabs } = await import("./payables-logic");
    expect(visibleTabs(["payables.read", "invoice.approve"])).toEqual(ALL_TABS);
    expect(visibleTabs(null)).toEqual(ALL_TABS);
  });

  it("shows only what the approval right covers, never suppliers or settings", async () => {
    const { visibleTabs } = await import("./payables-logic");
    expect(visibleTabs(["invoice.approve"])).toEqual(["bills"]);
    expect(visibleTabs(["purchase.approve"])).toEqual(["orders"]);
    expect(visibleTabs(["payment.release"])).toEqual(["bills", "payments"]);
    expect(visibleTabs(["invoice.approve", "purchase.approve", "payment.release"])).toEqual(["bills", "orders", "payments"]);
    expect(visibleTabs([])).toEqual([]);
  });

  it("offers only the buttons the person could use", async () => {
    const { heldActions, offered } = await import("./payables-logic");
    expect(offered(["invoice.approve"])).toEqual({ addBill: false, runAgent: false, askPurchase: false, prepareBatch: false });
    expect(offered(null)).toEqual({ addBill: true, runAgent: true, askPurchase: true, prepareBatch: true });
    expect(heldActions([{ actions: ["a"] }, { actions: ["b", "a"] }])).toEqual(["a", "b"]);
    expect(heldActions([{ actions: ["a"] }, { actions: null }])).toBeNull();
  });
});
