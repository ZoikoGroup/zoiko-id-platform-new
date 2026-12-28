import { SkuEstimator } from "./sku-estimator";

export type SkuPriceList = {
  market: string;
  currency: string | null;
  rate_card: { version: number; effective_from: string | null } | null;
  skus: { sku: string; family: string; label: string; covers: string; currency: string; charge_unit: string; included_units: number; unit_amount: string; minimum_amount: string | null; minimum_model: "FLOOR" | "PLATFORM_FEE" | null }[];
  note: string;
};

export const SKU_MARKETS = ["US", "UK", "EU", "IN", "CA", "ZA", "KE", "NG", "AU", "SG"] as const;

const fmt = (amount: string, currency: string) => new Intl.NumberFormat("en-US", { style: "currency", currency, minimumFractionDigits: 2, maximumFractionDigits: 6 }).format(Number(amount));

/** What one SKU costs, in words. Prices are the live rate card's list prices, never computed here. */
export function skuCharge(s: SkuPriceList["skus"][number]): string {
  if (s.minimum_model === "FLOOR" && s.minimum_amount) return `${fmt(s.minimum_amount, s.currency)} minimum spend a month`;
  if (s.minimum_model === "PLATFORM_FEE" && s.minimum_amount) return `${fmt(s.minimum_amount, s.currency)} a month with ${s.included_units.toLocaleString("en-GB")} included, then ${fmt(s.unit_amount, s.currency)} each`;
  return `${fmt(s.unit_amount, s.currency)} per ${s.charge_unit}`;
}

/** The list price of every SKU in one market, grouped by service family. Shown only when the live rate card prices the market. */
export function SkuPrices({ list, market }: { list: SkuPriceList | null; market: string }) {
  const families = [...new Set((list?.skus ?? []).map((s) => s.family))];
  return (
    <section aria-labelledby="sku-h" className="space-y-3">
      <h2 id="sku-h" className="text-2xl font-semibold">Prices by market</h2>
      <nav aria-label="Market" className="flex flex-wrap gap-2">
        {SKU_MARKETS.map((m) => (
          <a key={m} href={`?market=${m}#sku-h`} aria-current={m === market ? "true" : undefined} className={`rounded-control border px-3 py-1 text-sm ${m === market ? "border-ink bg-hover font-medium" : "border-border"}`}>{m}</a>
        ))}
      </nav>
      {!list || list.skus.length === 0 ? (
        <p className="text-sm text-ink-muted">No list prices are published for this market yet. Ask us for a quote.</p>
      ) : (
        <div className="space-y-4">
          {families.map((f) => (
            <table key={f} className="w-full text-sm">
              <caption className="py-1 text-left text-xs font-semibold uppercase text-ink-subtle">{f}</caption>
              <tbody>
                {list.skus.filter((s) => s.family === f).map((s) => (
                  <tr key={s.sku} className="border-t border-border">
                    <th scope="row" className="py-2 pr-4 text-left font-normal">
                      {s.label}
                      {s.covers ? <span className="block text-xs text-ink-muted">{s.covers}</span> : null}
                    </th>
                    <td className="py-2 text-right tabular-nums">{skuCharge(s)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ))}
          <p className="text-xs text-ink-muted">Rate card v{list.rate_card?.version}, {list.currency}. {list.note}</p>
          <SkuEstimator list={list} market={market} />
        </div>
      )}
    </section>
  );
}

const PLAN_SKUS = ["PLAN-ESS", "PLAN-BUS", "INFRA-START", "INFRA-PRO"] as const;

/** The plans, from the live rate card: monthly minimums and the two infrastructure options, plus the plans that have no list price. */
export function PlanSummary({ list }: { list: SkuPriceList | null }) {
  const by = new Map((list?.skus ?? []).map((s) => [s.sku, s]));
  const priced = PLAN_SKUS.map((k) => by.get(k)).filter((s): s is SkuPriceList["skus"][number] => s !== undefined);
  return (
    <section id="plans" aria-labelledby="plans-h" className="space-y-3">
      <h2 id="plans-h" className="text-2xl font-semibold">Plans</h2>
      <ul className="grid gap-3 md:grid-cols-2">
        <li className="rounded-control border border-border p-3"><span className="font-medium">Developer sandbox</span><span className="block text-sm text-ink-muted">Free, for testing. No production use.</span></li>
        {priced.map((s) => (
          <li key={s.sku} className="rounded-control border border-border p-3">
            <span className="font-medium">{s.label}</span>
            <span className="block text-sm tabular-nums">{skuCharge(s)}</span>
            {s.covers ? <span className="block text-xs text-ink-muted">{s.covers}</span> : null}
          </li>
        ))}
        <li className="rounded-control border border-border p-3"><span className="font-medium">Enterprise</span><span className="block text-sm text-ink-muted">Priced by agreement. Contact sales.</span></li>
        <li className="rounded-control border border-border p-3"><span className="font-medium">Embedded Partner</span><span className="block text-sm text-ink-muted">Quote only. Contact sales.</span></li>
      </ul>
      {priced.length === 0 ? <p className="text-sm text-ink-muted">Plan prices for this market are not published yet.</p> : null}
    </section>
  );
}
