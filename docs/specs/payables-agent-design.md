# Bills, purchases and payments for agents (accounts payable)

Status: built 8 Dec 2026 (CR-190) and 10 Dec 2026 (CR-191). The bill agent is always started by a person: by *Run bill agent*, or, when the company turns it on, in the request of the person who adds or corrects a bill; it is never a background job. A clearly read upload of a known supplier can become a bill at once (off by default). Approver emails (ZID-EM-162 to 165) and a daily summary of the agent's work (ZID-EM-166) go to the finance contact. Owner decisions marked **D-n** use the defaults below until the owner confirms them.

## Why

A company's agents could approve a vendor bill of any size: `invoices.approve` checked no amount and needed no mandate. The bills were typed in,
the supplier was free text, nothing went to a person, an approval could not be undone, purchase requests never moved, and there was no way to pay.
This design makes the platform's own payables tools safe enough for a real company, while keeping Zoiko iD what it is: the place that decides
**who may approve what, for whom, up to how much, and proves it afterwards**. It does not become an accounting system, and it never moves money itself.

## The flow

```
bill arrives (typed, uploaded PDF/image read by OCR, or the API)
  -> DRAFT (uploaded, fields to confirm) -> PENDING
  -> checks: supplier known and not blocked, supplier bank details not in a change hold, not a duplicate,
     purchase order matched within tolerance (when it names one), amount inside the company's agent band
  -> the agent approves ONLY when every check passes, the amount is inside the agent band and its mandate holds the amount
     (per-bill and total limits); otherwise the bill goes to people (AWAITING_APPROVAL) with the agent's findings
  -> people approve (one, or two different people above the two-person band; never whoever added the bill)
  -> APPROVED -> (payment batch) SCHEDULED -> PAID
     any time before payment: ON_HOLD (with a reason) / REJECTED / approval VOIDED
```

Bill statuses: `DRAFT`, `PENDING`, `ON_HOLD`, `AWAITING_APPROVAL`, `APPROVED`, `REJECTED`, `VOIDED`, `SCHEDULED`, `PAID`.
Every change is a row in an append-only bill history (who, person or agent, which signed tool action, why).

## Phases

| Phase | What |
|---|---|
| 1 Safety | Company payables policy (bands, D-1, D-2), bill statuses and history, the agent's approval limited by the bill amount and its mandate, routing to people, one- and two-person approval, hold, reject, void, the mandate resource fix |
| 2 Intake | Supplier register (blocked/active, verification reference, bank details sealed with the tenant key, masked in every answer), bank change with a second person and a hold (D-3), bill upload (PDF/image, scanned, sealed) read by OCR into a draft, duplicate checks (normalised reference, same supplier and amount within N days, D-4) |
| 3 Process | Purchase order lifecycle (REQUESTED, APPROVED, REJECTED, ORDERED, RECEIVED with amounts, CLOSED, CANCELLED), bill to PO matching with tolerance (D-5), bill lines, tax, due date, cost centre, automatic agent runs on new bills, emails to approvers |
| 4 Money | Payment batches from approved bills: an agent or person prepares, a different person releases with strong sign-in, export as an ISO 20022 pain.001 file or CSV for the company's bank, mark paid; outbox events for an accounting system (bill approved, batch released, bill paid) |

## Rules that do not change by setting

- An agent never adds a bill, never changes supplier bank details, never releases a payment.
- Whoever added a bill does not approve it. Two-person approvals need two different people. The person who releases a payment batch did not prepare it
  and did not approve any bill in it.
- An agent's approval needs a mandate that names `invoice.approve`, the tool and the bill (`invoice:*` or `invoice:<id>`), and that can hold the bill's
  amount in the bill's currency. Over the mandate's limits, or in another currency, the bill goes to people; it is never refused silently.
- Bank details are sealed with the tenant's key and shown masked (last four). A change takes effect only after a second person confirms it, and
  bills to that supplier cannot be approved by an agent during the hold.
- Nothing here moves money. A payment file is handed to the company's bank by the company.

## Owner decisions (defaults in force until confirmed)

- **D-1** Agent band: an agent may approve alone up to **1,000** in the policy currency (default **USD**). Changeable per company.
- **D-2** Two-person band: above **10,000** two different people approve.
- **D-3** Bank change hold: **72 hours** after a second person confirms.
- **D-4** Possible duplicate: same supplier and amount within **30 days**.
- **D-5** Purchase order match tolerance: **2%** of the order amount.
- **D-6** Accounting system connector: not chosen. Phase 4 gives events and files; a named connector (Zoho Books, QuickBooks, Xero, Tally) waits for the owner.
