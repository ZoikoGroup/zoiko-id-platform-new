# CR-190: Bills, purchases and payments for agents (accounts payable)

Status: built 8 Dec 2026, all four phases (uncommitted; not yet migrated on the rehearsal database). Design: [payables-agent-design.md](../payables-agent-design.md).

Source: owner instruction ("complete the invoice, purchase and payment gaps fully, production ready, from a real company point of view").

## Change

- **Action catalogue.** New actions: `payables.read` (R1), `payables.bill.create` (R2), `payables.bill.manage` (R2: hold, release, reject, void),
  `payables.policy.manage` (R3), `payables.supplier.manage` (R2), `payables.supplier.bank.change` (R3), `purchase.approve` (R2),
  `purchase.manage` (R2: order, receive, close, cancel), `payment.prepare` (R3). Existing: `invoice.approve` (people's approvals use it too),
  `purchase.create`, `payment.release`. A company's owner holds every catalogue action (CR-137), so the owner holds these at once.
- **Migrations** `machine_0019` onwards in the `agent` schema (tenant-scoped, row-level security): payables policy, bill statuses and fields,
  bill history (append-only), person approvals, suppliers, bank changes, bill documents, purchase order fields, payment batches.
- **`invoices.approve`** is limited by the bill's amount: the platform holds the amount on the agent's mandate before the call, and a bill outside
  the agent band or the mandate goes to people instead of being approved. It always needs a mandate.
- **Fix:** a platform tool run is checked against the real resource (`invoice:<bill>`, `purchase:<supplier or new>`, `evidence:<type>`), not
  `agent:<id>`. Mandates written for `invoice:*` and `purchase:*` (as the Mandates page fills them) were refused before.
- **Console:** Bills, Suppliers, Purchase orders and Payments screens; payables policy settings.

- **Bill agent.** The payables policy names the company's bill agent, its mandate and the person it acts for. A person presses
  *Run bill agent* (`POST /v1/machine/payables/bills/run-agent`, `invoice.approve` on that agent, at most 50 bills): one decision of the person's,
  then one gateway-checked tool run per waiting bill, each in its own savepoint. There is no unattended background run: a tool run carries a
  person's live decision, and `invoice.approve` needs a recent sign-in, which a background worker cannot have.
- **Payments.** A payment batch is prepared by `payments.prepare` (agent or person) or a person; a different person, who approved none of its bills,
  releases it with a strong sign-in; `POST .../batches/{id}/export` gives an ISO 20022 pain.001 or CSV file and moves the batch to EXPORTED;
  people record it as paid. Outbox events: `payables.bill.approved`, `payables.bill.sent_to_people`, `payables.batch.released`,
  `payables.batch.paid`, `payables.supplier.bank_change_confirmed`, and (for approver emails) `payables.bill.first_approval`, `payables.batch.prepared`,
  `payables.supplier.bank_change_requested`.
- **Approver emails.** Four templates, class Security / approval, sent to the BILLING contact with an Owner fallback (a role route may now name a
  fallback): ZID-EM-162 bill sent to people by the agent, ZID-EM-163 second approval needed, ZID-EM-164 supplier bank change to confirm,
  ZID-EM-165 payment batch ready to release. Each carries a short reference and an amount or count, never a supplier, a bank detail or who acted;
  the link goes to `/admin/payables` (`trusted_payables_url`). The estate is now 165 templates (security class 81). Enable them with
  `ZID_EMAIL_ENABLED_TEMPLATES`. Test: `test_email_pg.py::test_payables_approvers_are_told_what_waits_and_the_owner_when_there_is_no_finance_contact`.
- **Tests.** `test_payables_domain.py` (unit), `test_payables_people_pg.py`, `test_payables_migration_pg.py` (upgrade and downgrade over two
  tenants' existing bills), `test_tool_runs_pg.py`, `test_builtin_tools_pg.py`; web `payables-logic.test.ts`.

## Known limits

- OCR of an uploaded bill runs inside the request's database transaction.
- The bill list does not carry each bill's approvals; the release hint in the console may miss a first approver (the server enforces the rule).
- Approver emails go to the company's finance (BILLING) contact, or to the Owner when there is none, not to each person who holds `invoice.approve`; the second-approval email cannot leave out the person who approved first.

## Not in this change

A named accounting connector (D-6), email-in intake, e-invoicing networks (Peppol, GST IRN), exchange rates (a bill in another currency than the
policy or mandate always goes to people), direct bank or card payouts.
