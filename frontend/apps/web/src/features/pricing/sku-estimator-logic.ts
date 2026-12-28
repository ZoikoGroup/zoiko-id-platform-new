import type { SkuPriceList } from "./sku-prices";

export type SkuEstimate =
  | { quote_required: true; market: string | null; reason: string }
  | {
      quote_required: false;
      market: string;
      currency: string;
      rate_card: { version: number } | null;
      lines: { sku: string; label: string; kind: string; units: number; unit_amount: string; amount: string; note: string }[];
      total: string;
      shortfall: string;
      formula: string;
      note: string;
    };

export type EstimateChoice = { plan: "" | "ESSENTIALS" | "BUSINESS"; infrastructure: "" | "INFRA-START" | "INFRA-PRO"; decisions: string; quantities: Record<string, string> };

/** The SKUs a company can enter a volume for: priced per unit, so not the plan minimums and not the infrastructure options. */
export function usageSkus(list: SkuPriceList | null, infrastructure: string): SkuPriceList["skus"] {
  return (list?.skus ?? []).filter((s) => s.minimum_model === null && !(infrastructure && (s.sku === "API-DEC" || s.sku === "API-100K")));
}

/** A whole number from 0 to 1,000,000,000, as the cell takes it. An empty box means none. */
export function whole(v: string): number | null {
  const t = v.trim();
  if (t === "") return 0;
  if (!/^\d{1,10}$/.test(t)) return null;
  const n = Number(t);
  return n <= 1_000_000_000 ? n : null;
}

/** The request for the cell, or the first thing wrong with the boxes. Only SKUs with a volume are sent, and the standalone decision SKUs are never sent with an infrastructure option. */
export function estimateBody(market: string, c: EstimateChoice): { body: Record<string, unknown> } | { problem: string } {
  const volumes: Record<string, number> = {};
  for (const [sku, raw] of Object.entries(c.quantities)) {
    if ((sku === "API-DEC" || sku === "API-100K") && c.infrastructure) continue;
    const n = whole(raw);
    if (n === null) return { problem: `Enter a whole number for ${sku}.` };
    if (n > 0) volumes[sku] = n;
  }
  const decisions = whole(c.decisions);
  if (decisions === null) return { problem: "Enter a whole number of decisions." };
  const body: Record<string, unknown> = { market, volumes };
  if (c.plan) body.plan = c.plan;
  if (c.infrastructure) {
    body.infrastructure = c.infrastructure;
    body.decisions = decisions;
  }
  return { body };
}
