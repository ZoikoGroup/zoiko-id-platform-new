"use client";

import type { VerifyTierPrice } from "@zoiko/api-client";
import { Badge, Banner, Button, Card, Checkbox, DateTime, TextField } from "@zoiko/ui";
import { useState } from "react";

import { ApiErrorView, useCellMutation, useCellQuery } from "@/lib/op";

import { COMMERCIAL_KEY } from "./keys";
import { previewSentence, tierChanged, tierProblem } from "./verify-tiers-logic";

const KEY = [...COMMERCIAL_KEY, "verify-tiers"];

/** One tier: type the new price and the monthly minimum, read what it means, tick, save. A save adds a new price and keeps the old one as history. */
function TierRow({ tier }: { tier: VerifyTierPrice }) {
  const [charge, setCharge] = useState(String(Number(tier.charge)));
  const [minimum, setMinimum] = useState(String(Number(tier.minimum_monthly)));
  const [checked, setChecked] = useState(false);
  const draft = { charge, minimum };
  const problem = tierProblem(draft);
  const changed = tierChanged(draft, tier);
  const save = useCellMutation((api) => api.commercial.verifyTierSet(tier.tier, { charge: charge.trim(), minimum_monthly: minimum.trim(), market: tier.market }), {
    invalidate: [KEY],
    success: `${tier.name} price saved`,
    onSuccess: () => setChecked(false),
  });
  const preview = previewSentence(draft, tier.currency);
  return (
    <section aria-label={`${tier.name} price`} className="space-y-3 rounded-card border border-border p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-base font-semibold text-ink">{tier.name}</h3>
        <Badge tone="neutral" size="xs">
          Now {tier.currency} {Number(tier.charge)} per check, minimum {Number(tier.minimum_monthly)} a month
        </Badge>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          label={`Price per completed verification (${tier.currency})`}
          value={charge}
          onChange={(v) => {
            setCharge(v);
            setChecked(false);
          }}
          inputMode="decimal"
          description="What one finished check costs. Up to 6 decimals."
        />
        <TextField
          label={`Monthly minimum (${tier.currency})`}
          value={minimum}
          onChange={(v) => {
            setMinimum(v);
            setChecked(false);
          }}
          inputMode="decimal"
          description="A company pays at least this each month, even with few checks."
        />
      </div>
      {problem ? <p className="text-xs text-warn-fg">{problem}</p> : null}
      {preview ? (
        <p className="text-sm text-ink-muted" aria-live="polite">
          {preview}
        </p>
      ) : null}
      <Checkbox isSelected={checked} onChange={setChecked} isDisabled={Boolean(problem) || !changed}>
        I checked these numbers. They apply to companies that choose {tier.name} from now on.
      </Checkbox>
      <div className="flex items-center gap-3">
        <Button isDisabled={Boolean(problem) || !changed || !checked || save.isPending} onPress={() => save.mutate(undefined)}>
          {save.isPending ? "Saving…" : `Save ${tier.name} price`}
        </Button>
        {!changed ? <span className="text-xs text-ink-subtle">Change a number to save.</span> : null}
      </div>
      {save.isError ? <ApiErrorView error={save.error} title="The price was not saved" onRetry={() => save.reset()} /> : null}
    </section>
  );
}

/** The identity-verification plans (Essentials, Business, Advanced) and what each charges. Separate from the platform plan price book: a verification is priced per completed
 * check with a monthly minimum. A change adds a new price, keeps the old one, and applies to new choosers and the public estimate at once. */
export function VerifyTiersView() {
  const [market, setMarket] = useState("US");
  const list = useCellQuery([...KEY, market], (api) => api.commercial.verifyTiers(market));
  return (
    <div className="space-y-4">
      <label className="block text-sm font-medium text-ink">
        Market
        <select value={market} onChange={(e) => setMarket(e.target.value)} className="ml-3 rounded-md border border-border bg-surface px-2 py-1">
          {(list.data?.markets ?? [{ market, currency: "" }]).map((m) => (
            <option key={m.market} value={m.market}>
              {m.market} {m.currency}
            </option>
          ))}
        </select>
      </label>
      <Banner tone="info" title="How these prices work">
        A company is charged the greater of its checks times the price and the monthly minimum. A change applies to companies that choose the plan from then on and to the public price
        calculator. Prices are before tax: tax rates are set under Commercial, Pricing, Tax rates. A company already paying for a plan keeps the price it agreed. Every change is kept with your name and the time.
      </Banner>
      {list.isPending ? <p className="text-sm text-ink-muted">Loading…</p> : null}
      {list.error ? <ApiErrorView error={list.error} title="The prices could not be loaded" onRetry={() => void list.refetch()} /> : null}
      {list.data ? (
        <>
          <Card title="Plans and per-check prices" description="Change one plan at a time. Enterprise is priced by agreement with each company, so it has no price here.">
            <div className="space-y-4">
              {list.data.tiers.map((t) => (
                <TierRow key={`${t.tier}-${t.price_id}`} tier={t} />
              ))}
            </div>
          </Card>
          <Card title="Price history" description="Every price that was ever in force, newest first. Nothing is edited or removed.">
            <ul className="space-y-1.5 text-sm">
              {list.data.history.map((h) => (
                <li key={h.price_id} className="flex flex-wrap items-baseline gap-x-3">
                  <span className="font-medium text-ink">{h.name}</span>
                  <span className="tabular-nums text-ink-muted">
                    {h.currency} {Number(h.charge)} per check, minimum {Number(h.minimum_monthly)}
                  </span>
                  <span className="text-xs text-ink-subtle">
                    <DateTime value={h.set_at} />
                    {h.set_by ? "" : " · pricing page starting value"}
                    {h.note ? ` · ${h.note}` : ""}
                  </span>
                </li>
              ))}
            </ul>
          </Card>
        </>
      ) : null}
    </div>
  );
}
