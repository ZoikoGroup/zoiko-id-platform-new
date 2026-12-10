"use client";

import { Banner, Card, Select } from "@zoiko/ui";
import { useState } from "react";

import { QueryView, useCellQuery } from "@/lib/cell";

import { biggestDrop, challengeText, funnelRows, medianText, reasonText, WINDOWS } from "./insights-logic";

const pct = (r: number | null): string => (r === null ? "-" : `${Math.round(r * 100)}%`);

/** Where the company's customers stop, and why checks end the way they do, for its own live verifications. Counts and reason codes only: no person, no reference, no photograph.
 * It sits on the Overview beside the totals and the latest sessions, and reads the same company data. */
export function InsightsSection() {
  const [days, setDays] = useState(30);
  const q = useCellQuery(["verify-api", "overview", "insights", days], (api) => api.verifyApi.insights({ days, environment: "PRODUCTION" }), { refetchInterval: 60000 });
  return (
    <Card
      title="Where customers stop"
      description="Your live verifications in the period: how many reached each step, and how they ended."
      actions={
        <Select label="Period" options={WINDOWS.map((w) => ({ id: String(w.id), label: w.label }))} value={String(days)} onChange={(v) => setDays(Number(v))} />
      }
    >
      <QueryView query={q} loadingRows={3}>
        {(i) => {
          const rows = funnelRows(i);
          const drop = biggestDrop(i);
          const challenge = challengeText(i.challenge);
          if ((i.stages[0]?.count ?? 0) === 0) return <p className="text-sm text-ink-muted">No live verifications in this period yet.</p>;
          return (
            <div className="space-y-5">
              <table className="block w-full overflow-x-auto text-sm sm:table">
                <caption className="sr-only">Customers reaching each step</caption>
                <thead>
                  <tr className="text-left text-xs text-ink-muted">
                    <th scope="col" className="pb-1 font-medium">Step</th>
                    <th scope="col" className="pb-1 text-right font-medium">Customers</th>
                    <th scope="col" className="pb-1 text-right font-medium">Of the step before</th>
                    <th scope="col" className="w-1/3 pb-1 font-medium"><span className="sr-only">Share of all</span></th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.stage} className="border-t border-border">
                      <th scope="row" className="py-2 text-left font-medium text-ink">{r.label}</th>
                      <td className="py-2 text-right tabular-nums">{r.count}</td>
                      <td className="py-2 text-right tabular-nums text-ink-muted">{pct(r.ofPrevious)}</td>
                      <td className="py-2 pl-3">
                        <div aria-hidden className="h-2 w-full rounded-full bg-surface-sunken">
                          <div className="h-2 rounded-full bg-brand-600" style={{ width: `${Math.round((r.ofFirst ?? 0) * 100)}%` }} />
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {drop ? (
                <Banner tone="info" title={`Most people stop between "${drop.from}" and "${drop.to}"`}>
                  {drop.lost} customers did not get from one to the other. A customer who never opens the link, or leaves before the photographs, never reaches an answer.
                </Banner>
              ) : null}
              <dl className="grid grid-cols-2 gap-3 text-sm md:grid-cols-4">
                {[
                  ["Verified", i.ended.verified],
                  ["Not verified", i.ended.not_verified],
                  ["No answer", i.ended.inconclusive],
                  ["Needs a person's review", i.ended.review_required],
                  ["Link expired", i.ended.expired],
                  ["Cancelled", i.ended.canceled],
                  ["Still open", i.ended.still_open],
                  ["Usual time to an answer", medianText(i.median_seconds)],
                ].map(([k, v]) => (
                  <div key={String(k)} className="rounded-xl border border-border bg-surface p-3 shadow-sm">
                    <dt className="text-xs text-ink-muted">{k}</dt>
                    <dd className="mt-0.5 text-lg font-semibold tabular-nums text-ink">{v}</dd>
                  </div>
                ))}
              </dl>
              <div>
                <h3 className="text-sm font-semibold text-ink">Why checks ended the way they did</h3>
                {i.reasons.length ? (
                  <ul className="mt-2 divide-y divide-border rounded-xl border border-border bg-surface text-sm">
                    {i.reasons.map((r) => (
                      <li key={r.code} className="flex items-center justify-between gap-3 px-3 py-2">
                        <span>{reasonText(r.code)}</span>
                        <span className="tabular-nums text-ink-muted">{r.count}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-1 text-sm text-ink-muted">No reasons recorded in this period.</p>
                )}
                {challenge ? <p className="mt-2 text-sm text-ink-muted">{challenge}</p> : null}
                <p className="mt-2 text-xs text-ink-muted">{i.note}</p>
              </div>
            </div>
          );
        }}
      </QueryView>
    </Card>
  );
}
