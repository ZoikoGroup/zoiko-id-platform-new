"use client";

import type { VerifySettlementRun } from "@zoiko/api-client";
import { Badge, Banner, Button, Card, Checkbox, Dialog, EmptyState, Select } from "@zoiko/ui";
import { Receipt } from "lucide-react";
import { useMemo, useState } from "react";

import { ApiErrorView, useCellMutation, useCellQuery } from "@/lib/op";

import { COMMERCIAL_KEY } from "./keys";
import { endedMonths, failureText, runHeadline, statusLabel } from "./verify-settlement-logic";

const KEY = [...COMMERCIAL_KEY, "verify-settlements"];

function money(amount: string, currency: string): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(Number(amount));
}

/** The monthly settlement of identity-verification checks. A company pays its plan's minimum up front; once a month has ended, this charges each company what its checks came to
 * beyond what it already paid. It moves real money, so it asks for a tick first. A month already settled is skipped, and a failed charge is tried again on the next run. */
export function VerifySettlementView() {
  const months = useMemo(() => endedMonths(new Date()), []);
  const [month, setMonth] = useState(months[0]!);
  const [confirming, setConfirming] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const [last, setLast] = useState<VerifySettlementRun | null>(null);
  const list = useCellQuery([...KEY, month], (api) => api.commercial.verifySettlements(month));
  const run = useCellMutation((api) => api.commercial.verifySettlementRun(month), {
    invalidate: [KEY],
    onSuccess: (r) => {
      setLast(r);
      setConfirming(false);
      setAgreed(false);
    },
  });
  return (
    <div className="space-y-4">
      <Banner tone="info" title="How the monthly settlement works">
        A company pays its plan's monthly minimum up front. When a month has ended, this charges each company what its completed production checks came to beyond that: the greater of the checks
        times its price and its minimum, less what it already paid. The price each company signed is used, not today's. A month already settled is skipped, and a charge that failed is tried
        again on the next run.
      </Banner>
      <Card title="Settle a month" description="Only a month that has ended can be settled.">
        <div className="flex flex-wrap items-end gap-3">
          <div className="w-48">
            <Select
              label="Month"
              options={months.map((m) => ({ id: m, label: m }))}
              value={month}
              onChange={(v) => {
                setMonth(v);
                setLast(null);
              }}
            />
          </div>
          <Button onPress={() => setConfirming(true)}>Run settlement for {month}</Button>
        </div>
        {last && last.month === month ? (
          <div className="mt-4">
            <Banner tone={last.failed ? "warn" : "ok"} title={`Settlement run for ${last.month}`}>
              {runHeadline(last)} Charged in total: {last.total_charged}.
            </Banner>
          </div>
        ) : null}
        {run.isError ? (
          <div className="mt-4">
            <ApiErrorView error={run.error} title="The settlement did not run" onRetry={() => run.reset()} />
          </div>
        ) : null}
      </Card>
      <Card title={`Settlements for ${month}`} description="One row per company with a plan in that month." padded={false}>
        {list.isPending ? (
          <p className="p-4 text-sm text-ink-muted">Loading…</p>
        ) : list.error ? (
          <div className="p-4">
            <ApiErrorView error={list.error} title="The settlements could not be loaded" onRetry={() => void list.refetch()} />
          </div>
        ) : list.data.items.length === 0 ? (
          <EmptyState title="Nothing settled for this month yet" icon={Receipt} compact>
            Run the settlement to charge each company with a plan.
          </EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <caption className="sr-only">Settlements for {month}</caption>
              <thead>
                <tr className="border-b border-border text-left text-xs uppercase text-ink-subtle">
                  <th scope="col" className="px-4 py-2">
                    Company
                  </th>
                  <th scope="col" className="px-4 py-2">
                    Plan
                  </th>
                  <th scope="col" className="px-4 py-2 text-right">
                    Checks
                  </th>
                  <th scope="col" className="px-4 py-2 text-right">
                    Usage
                  </th>
                  <th scope="col" className="px-4 py-2 text-right">
                    Already paid
                  </th>
                  <th scope="col" className="px-4 py-2 text-right">
                    Charged
                  </th>
                  <th scope="col" className="px-4 py-2">
                    Result
                  </th>
                </tr>
              </thead>
              <tbody>
                {list.data.items.map((s) => {
                  const st = statusLabel(s);
                  return (
                    <tr key={s.settlement_id} className="border-b border-border last:border-0">
                      <td className="px-4 py-2 font-mono text-xs">{s.tenant_id.slice(0, 8)}</td>
                      <td className="px-4 py-2">{s.name}</td>
                      <td className="px-4 py-2 text-right tabular-nums">{s.checks}</td>
                      <td className="px-4 py-2 text-right tabular-nums">{money(s.usage_amount, s.currency)}</td>
                      <td className="px-4 py-2 text-right tabular-nums">{money(s.prepaid, s.currency)}</td>
                      <td className="px-4 py-2 text-right tabular-nums">{money(s.amount_due, s.currency)}
                        {Number(s.tax_amount) > 0 ? <span className="block text-xs text-ink-muted">plus {money(s.tax_amount, s.currency)} tax</span> : null}
                      </td>
                      <td className="px-4 py-2">
                        <Badge tone={st.tone} size="xs">
                          {st.label}
                        </Badge>
                        {s.failure_code ? <p className="mt-1 text-xs text-ink-muted">{failureText(s.failure_code)}</p> : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {confirming ? (
        <Dialog
          isOpen
          onOpenChange={(open) => !open && !run.isPending && setConfirming(false)}
          title={`Charge companies for ${month}?`}
          description="This charges each company's saved card for checks above the minimum it already paid. Companies that were already settled for this month are skipped."
          footer={
            <>
              <Button variant="secondary" isDisabled={run.isPending} onPress={() => setConfirming(false)}>
                Cancel
              </Button>
              <Button pending={run.isPending} isDisabled={!agreed} onPress={() => run.mutate(undefined)}>
                Charge now
              </Button>
            </>
          }
        >
          <Checkbox isSelected={agreed} onChange={setAgreed}>
            I understand this takes real payments for {month}.
          </Checkbox>
        </Dialog>
      ) : null}
    </div>
  );
}
