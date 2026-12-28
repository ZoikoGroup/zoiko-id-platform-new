"use client";

import { Banner, Button, TextField } from "@zoiko/ui";
import { useState } from "react";

import { estimateBody, usageSkus, type EstimateChoice, type SkuEstimate } from "./sku-estimator-logic";
import { skuCharge, type SkuPriceList } from "./sku-prices";

const money = (amount: string, currency: string) => new Intl.NumberFormat("en-US", { style: "currency", currency }).format(Number(amount));

/** A monthly estimate for the market chosen above, by the directive's formula. The cell does every sum and answers Quote required when a market is not priced; nothing here is a quote. */
export function SkuEstimator({ list, market }: { list: SkuPriceList; market: string }) {
  const [choice, setChoice] = useState<EstimateChoice>({ plan: "", infrastructure: "", decisions: "", quantities: {} });
  const [result, setResult] = useState<SkuEstimate | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const has = (sku: string) => list.skus.some((s) => s.sku === sku);

  async function run() {
    const built = estimateBody(market, choice);
    if ("problem" in built) return setError(built.problem);
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/pricing/sku-estimate", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(built.body) });
      const payload = (await res.json()) as SkuEstimate & { error?: { message?: string } };
      if (!res.ok) throw new Error(payload.error?.message ?? "The estimate could not be made.");
      setResult(payload);
    } catch (e) {
      setResult(null);
      setError(e instanceof Error ? e.message : "The estimate could not be made.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3 rounded-control border border-border p-4">
      <h3 className="text-lg font-semibold">Estimate a month in {market}</h3>
      <p className="text-sm text-ink-muted">Enter the checks you expect in a month. The plan minimum is a spend floor, not an extra fee: you pay the larger of the minimum and your usage, plus any additive charges.</p>
      <div className="grid gap-3 md:grid-cols-3">
        <label className="space-y-1 text-sm">
          <span className="font-medium">Verification plan</span>
          <select className="w-full rounded-control border border-border bg-surface p-2" value={choice.plan} onChange={(e) => setChoice({ ...choice, plan: e.target.value as EstimateChoice["plan"] })}>
            <option value="">No minimum</option>
            {has("PLAN-ESS") ? <option value="ESSENTIALS">Essentials</option> : null}
            {has("PLAN-BUS") ? <option value="BUSINESS">Business</option> : null}
          </select>
        </label>
        <label className="space-y-1 text-sm">
          <span className="font-medium">Infrastructure option</span>
          <select className="w-full rounded-control border border-border bg-surface p-2" value={choice.infrastructure} onChange={(e) => setChoice({ ...choice, infrastructure: e.target.value as EstimateChoice["infrastructure"] })}>
            <option value="">None</option>
            {has("INFRA-START") ? <option value="INFRA-START">Starter</option> : null}
            {has("INFRA-PRO") ? <option value="INFRA-PRO">Professional</option> : null}
          </select>
        </label>
        {choice.infrastructure ? <TextField label="Decisions in the month" inputMode="numeric" value={choice.decisions} onChange={(v) => setChoice({ ...choice, decisions: v })} /> : null}
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        {usageSkus(list, choice.infrastructure).map((s) => (
          <TextField
            key={s.sku}
            label={`${s.label} (${skuCharge(s)})`}
            inputMode="numeric"
            value={choice.quantities[s.sku] ?? ""}
            onChange={(v) => setChoice({ ...choice, quantities: { ...choice.quantities, [s.sku]: v } })}
          />
        ))}
      </div>
      <Button pending={busy} onPress={run}>Estimate</Button>
      {error ? <Banner tone="warn">{error}</Banner> : null}
      {result?.quote_required ? <Banner tone="info" title="Quote required">{result.reason}</Banner> : null}
      {result && !result.quote_required ? (
        <div className="space-y-2" aria-live="polite">
          <table className="w-full text-sm">
            <caption className="sr-only">Estimate for {result.market}</caption>
            <tbody>
              {result.lines.map((l, i) => (
                <tr key={`${l.sku}-${i}`} className="border-t border-border">
                  <th scope="row" className="py-1 pr-3 text-left font-normal">{l.label}<span className="block text-xs text-ink-muted">{l.units.toLocaleString("en-GB")} × {l.note}</span></th>
                  <td className="py-1 text-right tabular-nums">{money(l.amount, result.currency)}</td>
                </tr>
              ))}
              <tr className="border-t border-border-strong font-semibold">
                <th scope="row" className="py-2 pr-3 text-left">Estimated month, before tax</th>
                <td className="py-2 text-right tabular-nums">{money(result.total, result.currency)}</td>
              </tr>
            </tbody>
          </table>
          <p className="text-xs text-ink-muted">{result.formula}. {result.note}</p>
        </div>
      ) : null}
    </div>
  );
}
