import type { RateCardLine, RateCatalogue } from "@zoiko/api-client";

/** The service families in the order the directive lists them; anything else follows alphabetically, and the monthly minimums come last. */
const FAMILY_ORDER = ["IDV", "DOC", "BIO", "KYB", "SCR", "QUAL", "PRO", "WORK", "AUTHN", "DELEG", "VC", "SIGN", "EVID", "API", "REV", "SOV", "PLAN"];

export const FAMILY_NAME: Record<string, string> = {
  IDV: "Identity verification", DOC: "Document checks", BIO: "Biometrics", KYB: "Business verification", SCR: "Screening", QUAL: "Qualifications", PRO: "Professional licences",
  WORK: "Employment and insurance", AUTHN: "Authentication", DELEG: "Delegation and agents", VC: "Credentials", SIGN: "Signatures", EVID: "Evidence", API: "API and decisions",
  REV: "Review", SOV: "Sovereign environments", PLAN: "Monthly minimums and infrastructure",
};

export type SkuRow = { line: RateCardLine; label: string; covers: string };
export type FamilyGroup = { family: string; name: string; rows: SkuRow[] };

/** The markets a card has lines for, in the catalogue's order (the catalogue is the directive's own order: US, UK, EU, ...), each with its currency. */
export function marketsOf(lines: RateCardLine[], catalogue: RateCatalogue | undefined): { market: string; currency: string }[] {
  const present = new Map<string, string>();
  for (const l of lines) if (l.sku) present.set(l.country, l.currency);
  const order = catalogue?.markets.map((m) => m.market) ?? [];
  const known = order.filter((m) => present.has(m));
  const rest = [...present.keys()].filter((m) => !order.includes(m)).sort();
  return [...known, ...rest].map((market) => ({ market, currency: present.get(market) ?? "" }));
}

/** One market's SKU lines grouped by service family, each row with the catalogue's name and what it covers. A SKU the catalogue does not know is still shown, by its code. */
export function groupByFamily(lines: RateCardLine[], market: string, catalogue: RateCatalogue | undefined): FamilyGroup[] {
  const info = new Map((catalogue?.skus ?? []).map((s) => [s.sku, s]));
  const byFamily = new Map<string, SkuRow[]>();
  for (const line of lines) {
    if (line.country !== market || !line.sku) continue;
    const meta = info.get(line.sku);
    const rows = byFamily.get(line.family) ?? [];
    rows.push({ line, label: meta?.label ?? line.sku, covers: meta?.covers ?? "" });
    byFamily.set(line.family, rows);
  }
  const rank = (f: string) => (FAMILY_ORDER.includes(f) ? FAMILY_ORDER.indexOf(f) : FAMILY_ORDER.length);
  return [...byFamily.entries()]
    .sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b))
    .map(([family, rows]) => ({ family, name: FAMILY_NAME[family] ?? family, rows: rows.sort((x, y) => x.line.sku.localeCompare(y.line.sku)) }));
}

/** A price keeps its small decimals (0.03 must not read as 0.0). */
export function money(amount: string, currency: string): string {
  const n = Number(amount);
  if (!Number.isFinite(n)) return amount;
  return new Intl.NumberFormat("en-US", { style: "currency", currency, minimumFractionDigits: 2, maximumFractionDigits: 6 }).format(n);
}

/** What the line charges, in words: a rate per unit, a monthly minimum that is a spend floor, or a monthly fee with decisions included. */
export function describeCharge(l: RateCardLine): string {
  if (l.minimum_model === "FLOOR" && l.minimum_amount) return `${money(l.minimum_amount, l.currency)} minimum spend a month (counts usage, not added to it)`;
  if (l.minimum_model === "PLATFORM_FEE" && l.minimum_amount)
    return `${money(l.minimum_amount, l.currency)} a month, ${l.included_units.toLocaleString("en-GB")} included, then ${money(l.unit_amount, l.currency)} each`;
  return `${money(l.unit_amount, l.currency)} per ${l.charge_unit}`;
}

/** Which amount a click on this line edits: the monthly minimum for a minimum or a fee, the unit price for everything else. */
export function editableField(l: RateCardLine): "minimum_amount" | "unit_amount" {
  return l.minimum_model ? "minimum_amount" : "unit_amount";
}

/** Is this a number the cell will take as a price (positive, up to six decimals)? */
export const validAmount = (v: string): boolean => /^\d+(\.\d{1,6})?$/.test(v.trim()) && Number(v) > 0;

/** The body that writes the line again with one amount changed. The cell replaces the line with the same family, SKU, market and period. */
export function lineBody(l: RateCardLine, patch: { amount: string; overage?: string }): Record<string, unknown> {
  const field = editableField(l);
  const next = { ...l, [field]: patch.amount.trim() } as RateCardLine;
  if (l.minimum_model === "PLATFORM_FEE" && patch.overage !== undefined && validAmount(patch.overage)) next.unit_amount = patch.overage.trim();
  return {
    family: next.family, sku: next.sku, country: next.country, period: next.period, currency: next.currency, charge_unit: next.charge_unit,
    included_units: next.included_units, unit_amount: next.unit_amount, minimum_amount: next.minimum_amount, minimum_model: next.minimum_model, source_ref: next.source_ref,
  };
}

/** The card to open first: the live one, else the newest draft, else the newest of any state. */
export function pickCard<T extends { card_id: string; status: string; version: number }>(cards: T[]): T | undefined {
  const byNewest = [...cards].sort((a, b) => b.version - a.version);
  return byNewest.find((c) => c.status === "ACTIVE") ?? byNewest.find((c) => c.status === "DRAFT") ?? byNewest[0];
}

export type TierChange = { tier: "essentials" | "business" | "advanced"; name: string; charge: string; minimum: string; same: boolean };

const TIER_SOURCE = [
  { tier: "essentials", name: "Essentials", unit: "IDV-STD", floor: "PLAN-ESS" },
  { tier: "business", name: "Business", unit: "IDV-ENH", floor: "PLAN-BUS" },
  { tier: "advanced", name: "Advanced", unit: "IDV-CMP", floor: null },
] as const;

/** What the identity verification tiers would be if they took the live rate card's prices: the per-check price of the standard, enhanced and complete checks, and the plan minimums. Advanced has no
 * minimum SKU in the directive, so it keeps the minimum it has. Only a USD market can be applied (the tier list is in one currency). `same` says the tier already has those numbers. */
export function tierChanges(lines: RateCardLine[], market: string, tiers: { tier: string; charge: string; minimum_monthly: string; currency: string }[]): TierChange[] {
  const at = (sku: string) => lines.find((l) => l.sku === sku && l.country === market);
  const out: TierChange[] = [];
  for (const t of TIER_SOURCE) {
    const unit = at(t.unit);
    const now = tiers.find((x) => x.tier === t.tier);
    const floor = t.floor ? at(t.floor)?.minimum_amount : now?.minimum_monthly;
    if (!unit || unit.currency !== "USD" || floor == null) continue;
    const charge = String(Number(unit.unit_amount));
    const minimum = String(Number(floor));
    out.push({ tier: t.tier, name: t.name, charge, minimum, same: Boolean(now) && Number(now?.charge) === Number(charge) && Number(now?.minimum_monthly) === Number(minimum) });
  }
  return out;
}
