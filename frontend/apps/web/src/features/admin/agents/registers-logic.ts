/** Checks for the "add a vendor bill" form, so a bad amount is caught before the request. The cell checks the same rules. */

const AMOUNT = /^\d{1,10}(\.\d{1,2})?$/;

export type BillForm = { vendor: string; reference: string; amount: string; currency: string };

/** What is wrong with the form, as plain sentences. Empty when it can be sent. */
export function billProblems(f: BillForm): string[] {
  const out: string[] = [];
  if (!f.vendor.trim()) out.push("Enter the vendor.");
  if (!f.reference.trim()) out.push("Enter the bill's reference.");
  if (!AMOUNT.test(f.amount.trim()) || Number(f.amount) <= 0) out.push("The amount is a number above zero with at most two decimals.");
  if (!/^[A-Z]{3}$/.test(f.currency.trim())) out.push("The currency is three capital letters, such as GBP.");
  return out;
}

export function billBody(f: BillForm): BillForm {
  return { vendor: f.vendor.trim(), reference: f.reference.trim(), amount: f.amount.trim(), currency: f.currency.trim() };
}
