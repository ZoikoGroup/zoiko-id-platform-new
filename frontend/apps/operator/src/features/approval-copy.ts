/** Words the access screens use, by how this cell runs the operator plane (CR-195).
 *
 * `governed`: access is requested by one person and approved by another (two for the highest-risk capabilities).
 * `single`: governed mode with ZID_OPERATOR_SINGLE_APPROVER, or direct mode. One operator may take every side of an approval,
 * but each step is still taken and recorded. The customer's lockbox is never skipped in either. */

export function approvalsDescription(single: boolean): string {
  return single
    ? "You may approve your own requests. Each step (request, approve, activate) is still taken and recorded under your name, and a capability that reads customer data still waits for the customer's lockbox approval."
    : "Independent approval: you can never approve your own request, the same approver never counts twice, and R3 / key / evidence / export capabilities need two people.";
}

export function approveSuccessText(state: string, single: boolean): string {
  if (state === "APPROVED") return "Approved: the requester can activate it";
  return single ? "Approval recorded" : "Approval recorded: a second approver is still required";
}

export function approvalsNeededText(requiredApprovals: number, single: boolean): string {
  if (single) return "One approval (yours)";
  return requiredApprovals === 2 ? "Two people" : "One independent approver";
}

export function separationOfDutiesText(single: boolean): string {
  return single
    ? "Powers that must never sit in one account (production admin, evidence admin, key admin, security policy) still cannot be held together. Pairs that need a second person, such as a pack author and its approver, may be held by one operator."
    : "You may hold at most one capability of each set at a time, and never approve a request that conflicts with your own access.";
}

export function reviewsDescription(single: boolean): string {
  return single
    ? "Every break-glass is reviewed. You may review your own, and the review is recorded as yours."
    : "Every break-glass is reviewed by someone other than the operator who used it.";
}

export const BREAK_GLASS_DESCRIPTION =
  "For emergencies only. Scope, duration, separation of duties, your security state, the cell and the tenant's operator jurisdiction rule still apply, and so does the customer's lockbox for anything that reads customer data. Only the approval step is skipped.";

export const BREAK_GLASS_HINT =
  "Active at once without approvals. Anything that reads customer data still needs the customer's lockbox approval, so it is refused here and requested as normal access. Security is alerted immediately and a post-review is mandatory.";

export function modeText(mode: "governed" | "direct", singleApprover: boolean): string {
  if (mode === "direct") return "Single operator (no second approver)";
  return singleApprover ? "Governed, single approver (you request, approve, activate and review your own actions)" : "Governed (access requests and approvals)";
}
