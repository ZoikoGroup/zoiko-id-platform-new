"use client";

import type { TaxRate } from "@zoiko/api-client";
import { Badge, Banner, Button, Card, Checkbox, TextField } from "@zoiko/ui";
import { useState } from "react";

import { ApiErrorView, useCellMutation, useCellQuery } from "@/lib/op";

import { COMMERCIAL_KEY } from "./keys";
import { countryName, MARKETS, rowReady, SUGGESTIONS, type Suggestion } from "./tax-rates-logic";

const KEY = [...COMMERCIAL_KEY, "tax-rates"];
const INPUT = "w-full rounded-md border border-border bg-surface px-2 py-1";

type Draft = { taxName: string; percent: string };
type Save = { country: string; tax_name: string; percent: string };

/** The tax register by billing country, for every charge: identity verification, plan fees and invoices. A country with no rate cannot buy online; 0 charges no tax.
 * Pick a market, tick the countries, save: the tax name and usual rate are already filled in and can be changed. */
export function TaxRates() {
  const list = useCellQuery(KEY, (api) => api.commercial.taxRates());
  const [market, setMarket] = useState("UK");
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [ticked, setTicked] = useState<string[]>([]);
  const saved = new Map<string, TaxRate>((list.data?.rates ?? []).map((r) => [r.country, r]));
  const save = useCellMutation(
    async (api, rows: Save[]) => {
      // one country at a time, so each is its own entry in the change log; a failure stops there and keeps what was saved
      for (const r of rows) await api.commercial.taxRateSet(r.country, { tax_name: r.tax_name, percent: r.percent });
      return rows.length;
    },
    { invalidate: [KEY], success: "Tax rates saved", onSuccess: () => setTicked([]) },
  );
  const draftOf = (s: Suggestion): Draft => drafts[s.country] ?? { taxName: saved.get(s.country)?.tax_name ?? s.taxName, percent: saved.get(s.country)?.percent ?? s.percent };
  const shown = SUGGESTIONS.filter((s) => s.market === market);
  const chosen = SUGGESTIONS.filter((s) => ticked.includes(s.country));
  const ready = chosen.length > 0 && chosen.every((s) => rowReady(draftOf(s)));
  const change = (s: Suggestion, patch: Partial<Draft>) => {
    setDrafts({ ...drafts, [s.country]: { ...draftOf(s), ...patch } });
    if (!ticked.includes(s.country)) setTicked([...ticked, s.country]);
  };
  const allShown = shown.every((s) => ticked.includes(s.country));

  return (
    <Card title="Tax rates" description="Added on top of identity verification, plan fees and invoices, by the buyer's country. Pick a market, tick the countries where you are registered to collect, and save.">
      <div className="space-y-4">
        <Banner tone="warn" title="Check the rates before you save">
          The filled-in figures are the usual standard rates, to save typing. Tax law changes, so confirm them with Finance. A country with no saved rate cannot buy online; save 0 to charge no tax.
        </Banner>
        <div className="flex flex-wrap items-center gap-3">
          <label className="text-sm font-medium text-ink">
            Market
            <select value={market} onChange={(e) => setMarket(e.target.value)} className="ml-3 rounded-md border border-border bg-surface px-2 py-1">
              {MARKETS.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </label>
          <Button size="sm" variant="secondary" onPress={() => setTicked(allShown ? ticked.filter((c) => !shown.some((s) => s.country === c)) : [...new Set([...ticked, ...shown.map((s) => s.country)])])}>
            {allShown ? "Untick all shown" : "Tick all shown"}
          </Button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <caption className="sr-only">Tax rate by country for the chosen market</caption>
            <thead>
              <tr className="border-b border-border text-left text-ink-muted">
                <th className="py-2 pr-3 font-medium">Country</th>
                <th className="py-2 pr-3 font-medium">Tax name</th>
                <th className="py-2 pr-3 font-medium">Rate (%)</th>
                <th className="py-2 font-medium">Saved now</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((s) => {
                const draft = draftOf(s);
                const now = saved.get(s.country);
                return (
                  <tr key={s.country} className="border-b border-border align-top">
                    <td className="py-2 pr-3">
                      <Checkbox isSelected={ticked.includes(s.country)} onChange={(on) => setTicked(on ? [...ticked, s.country] : ticked.filter((c) => c !== s.country))}>
                        {countryName(s.country)} ({s.country})
                      </Checkbox>
                      {s.note ? <p className="mt-1 text-xs text-ink-muted">{s.note}</p> : null}
                    </td>
                    <td className="py-2 pr-3">
                      <input aria-label={`Tax name for ${countryName(s.country)}`} className={INPUT} value={draft.taxName} onChange={(e) => change(s, { taxName: e.target.value })} />
                    </td>
                    <td className="w-28 py-2 pr-3">
                      <input aria-label={`Rate for ${countryName(s.country)}`} className={INPUT} inputMode="decimal" value={draft.percent} onChange={(e) => change(s, { percent: e.target.value })} />
                    </td>
                    <td className="py-2">{now ? <Badge tone="ok" size="sm">{`${now.tax_name} ${now.percent}%`}</Badge> : <span className="text-ink-muted">Not set</span>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <Button
          isDisabled={!ready || save.isPending}
          onPress={() => save.mutate(chosen.map((s) => ({ country: s.country, tax_name: draftOf(s).taxName.trim(), percent: draftOf(s).percent.trim() })))}
        >
          {save.isPending ? "Saving…" : chosen.length ? `Save ${chosen.length} ${chosen.length === 1 ? "country" : "countries"}` : "Tick a country to save"}
        </Button>
        {chosen.length > 0 && !ready ? <p className="text-sm text-warn-fg">A ticked country has no tax name or rate yet.</p> : null}
        {save.isError ? <ApiErrorView error={save.error} title="Not all rates were saved" onRetry={() => save.reset()} /> : null}
        {list.error ? <ApiErrorView error={list.error} title="The rates could not be loaded" onRetry={() => void list.refetch()} /> : null}
        {saved.size > 0 ? (
          <section aria-label="Countries with a saved rate">
            <h3 className="text-sm font-semibold text-ink">Saved rates</h3>
            <ul className="mt-2 space-y-1.5 text-sm">
              {[...saved.values()].map((r) => (
                <li key={r.country} className="flex flex-wrap items-center gap-x-3">
                  <span className="font-medium text-ink">{countryName(r.country)}</span>
                  <span className="tabular-nums text-ink-muted">
                    {r.tax_name} {r.percent}%
                  </span>
                  <Button size="sm" variant="secondary" isDisabled={save.isPending} onPress={() => save.mutate([{ country: r.country, tax_name: r.tax_name, percent: "" }])}>
                    Remove rate
                  </Button>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>
    </Card>
  );
}
