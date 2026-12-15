# CR-195: an Owner gives members the right to approve bills, purchases and payments

Status: built 15 Dec 2026 (uncommitted). Target: Team page, Delegations tab; payables approvals (CR-190).

Source: owner instruction ("as the owner I give permission to member to approve invoices or anything, then they can approve them"). Scope chosen by the owner: bills and payments only; role grants, ownership transfer and billing delegation stay out.

## Change

- **`/v1/tenant/approval-rights`** (list, give, take back, and `/me` for a person's own). Giving is an ordinary authority grant issued as a child of the Owner's own grant, so it can carry nothing the Owner does not hold. It is person-bound, cannot be handed on, always has a spending limit and an end date (default 90 days, at most 365), and names only `invoice.approve`, `purchase.approve` and `payment.release`.
- **Who may give**: an active Owner, to an active member who is not themselves and not an Owner. Giving again replaces the earlier right from the same giver. Taking back is immediate.
- **The limit is enforced where the money is.** The policy decision point does not see a bill's amount, so approving a bill and releasing a payment batch now check the person's own limit (`APPROVAL_LIMIT_EXCEEDED`, `APPROVAL_LIMIT_CURRENCY`). A grant with no limit (an Owner's) never refuses.
- **Unchanged**: whoever added a bill never approves it; bills above the two-person band still need two different people; a batch is released by someone who neither prepared it nor approved a bill in it.
- **Audit**: `tenant.approval_rights.granted` and `tenant.approval_rights.taken_back` (ids, kinds, limit and end date; never a bill), besides the grant's own issuance record.
- **Screen**: Team > Delegations > "Approval rights" (hidden from anyone who cannot read the company's authority grants).

## Asking and telling

- A member asks from the Team page (Delegations tab): kinds, largest amount, currency and a reason, sent as an ordinary access request. The Owner sees "Waiting requests" in the Approval rights card; "Give..." opens the give form already filled in from the request (and closes the request once the rights are given), "Decline" closes it. A member also sees the rights they hold and can withdraw an open ask.
- The member gets an email when the right is given (ZID-EM-169: kinds, limit, end date) and when it is taken back (ZID-EM-170: kinds). Events `tenant.approval_rights.granted` / `.taken_back` carry no bill, supplier or bank data.
- Route matrix: the shipped setting stays REPORT_ONLY (an Owner ruling). A deployment can turn enforcement on with `ZID_ROUTE_MATRIX_ENFORCEMENT=ENFORCED` (anything else is ignored). The three approval-rights routes are gated; a member's own routes (`/me`, asking, withdrawing) are exempt, so enforcement does not lock members out of asking.

## Not built

- Flipping the shipped default to ENFORCED: needs the Owners to read what REPORT_ONLY has recorded first.
- Browser test of the new request screens (types and logic tests only).

## Tests

`tests/component/test_approval_rights_pg.py` (rules, and the whole flow through the API with real tokens and the real decision point), `frontend/apps/web/src/features/admin/team/approval-rights-logic.test.ts`.
