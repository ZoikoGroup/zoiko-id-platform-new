/** Plain words and money for a member's limits page. Pure: nothing here reads or writes anything. */

const ACTION_WORDS: Record<string, string> = {
  "invoice.approve": "Approve supplier bills",
  "payment.release": "Release payment batches",
  "purchase.approve": "Approve purchase orders",
  "purchase.create": "Raise purchase requests",
  "payment.prepare": "Prepare payment batches",
  "payables.read": "See payables",
};

/** "invoice.approve" -> "Approve supplier bills"; an action with no wording of its own is spelled out ("Some action"). */
export function actionWords(actions: readonly string[]): string[] {
  return actions.map((a) => ACTION_WORDS[a] ?? a.replace(/[._]+/g, " ").replace(/^./, (c) => c.toUpperCase()));
}

/** "USD 8,000.00" from "8000.000000000" and "USD"; "8,000.00" when the money has no currency. An unreadable amount stays as it was. */
export function money(amount: string | number | null | undefined, currency?: string | null): string {
  if (amount === null || amount === undefined || amount === "") return "—";
  const n = Number(amount);
  if (!Number.isFinite(n)) return String(amount);
  const text = n.toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return currency ? `${currency.toUpperCase()} ${text}` : text;
}

/** How much of a limit is used, 0 to 100, for the bar. */
export function usedPercent(used: number, limit: number): number {
  if (!Number.isFinite(used) || !Number.isFinite(limit) || limit <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((used / limit) * 100)));
}
