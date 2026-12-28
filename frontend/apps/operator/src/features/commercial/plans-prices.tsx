"use client";

import { useQueryClient } from "@tanstack/react-query";
import type { PriceBookDetail, PriceBookSummary } from "@zoiko/api-client";
import { Badge, Banner, Button, Card, Checkbox, Select, TextField } from "@zoiko/ui";
import { CheckCircle2, Circle } from "lucide-react";
import { useMemo, useState } from "react";

import { ApiErrorView, QueryView, useCellMutation, useCellQuery } from "@/lib/op";

import { COMMERCIAL_KEY } from "./keys";
import { useDirectMode, useSingleApprover } from "./mode";
import {
  PRICE_ITEMS,
  PLAN_LABEL,
  SELF_SERVE_PLANS,
  approvedBook,
  bigChange,
  changeSentence,
  itemById,
  lineOf,
  parseAmount,
  planLabel,
  priceText,
  readyToSell,
  setupChecklist,
  type PriceItemId,
} from "./plans-prices-logic";

/** The simple way to see and change what customers pay. Pick what to change and the plan from the dropdowns, type the amount, save. The page explains each step in
 * plain words; the cell still validates and applies the change, and the older price book screens stay under "Price books (advanced)". */
export function PlansAndPrices() {
  const books = useCellQuery([...COMMERCIAL_KEY, "books"], (api) => api.commercial.books());
  const live = approvedBook(books.data?.items ?? []);
  const book = useCellQuery([...COMMERCIAL_KEY, "book", live?.price_book_id ?? "none"], (api) => api.commercial.book(live!.price_book_id), { enabled: Boolean(live) });
  return (
    <div className="space-y-4">
      <HowItWorks />
      <QueryView query={books}>
        {() => (
          <>
            <FirstPrices books={books.data?.items ?? []} live={live} />
            <Checklist live={live} book={book.data} />
            <WhatYouCharge live={live} book={book.data} />
            <ChangePrice live={live} book={book.data} />
          </>
        )}
      </QueryView>
    </div>
  );
}

function HowItWorks() {
  return (
    <Card title="How pricing works" description="Three things to know before you change a price.">
      <ol className="list-decimal space-y-1.5 pl-5 text-sm text-ink">
        <li>
          <span className="font-medium">One price for every region.</span> A plan costs the same wherever the company is.
        </li>
        <li>
          <span className="font-medium">New purchases only.</span> A company that already has a plan keeps the price it signed. Your change applies to anyone who buys or is
          set up after you save.
        </li>
        <li>
          <span className="font-medium">Nothing is lost.</span> Every change is saved as a new version of the price list with your name on it. The old versions are kept.
        </li>
      </ol>
    </Card>
  );
}

/** The first publication. Until a price list is approved nothing can be bought, and the way to approve one used to be buried under "Price books, advanced". This shows
 * the waiting draft's monthly fees, lets the operator correct them, says whether the list is complete, and approves it with one button. The cell still decides:
 * in governed mode the author cannot approve their own list, and an incomplete list is refused. */
function FirstPrices({ books, live }: { books: PriceBookSummary[]; live: PriceBookSummary | undefined }) {
  const single = useSingleApprover();
  const qc = useQueryClient();
  const draft = useMemo(() => books.filter((b) => b.status === "DRAFT").sort((a, b) => b.version - a.version)[0], [books]);
  const id = draft?.price_book_id ?? "none";
  const detail = useCellQuery([...COMMERCIAL_KEY, "book", id], (api) => api.commercial.book(id), { enabled: Boolean(draft) && !live });
  const readiness = useCellQuery([...COMMERCIAL_KEY, "readiness", id], (api) => api.commercial.bookReadiness(id), { enabled: Boolean(draft) && !live });
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [checked, setChecked] = useState(false);
  const base = PRICE_ITEMS[0]!;
  const plans = ["LAUNCH", "BUSINESS", "SCALE", "ENTERPRISE"] as const;

  const saved = (p: string) => (detail.data ? (lineOf(detail.data.lines, base.id, p)?.unit_rate ?? null) : null);
  const shown = (p: string) => typed[p] ?? (saved(p) !== null ? String(Number(saved(p))) : "");
  const parsedOf = (p: string) => parseAmount(shown(p), base);
  const changed = plans.filter((p) => typed[p] !== undefined && saved(p) !== null && Number(parsedOf(p).ok ? (parsedOf(p) as { ok: true; value: string }).value : NaN) !== Number(saved(p)));
  const allValid = plans.every((p) => saved(p) === null || parsedOf(p).ok);

  const saveFees = useCellMutation(
    async (api) => {
      for (const p of changed) {
        const line = lineOf(detail.data!.lines, base.id, p)!;
        const parsed = parsedOf(p);
        if (!parsed.ok) continue;
        await api.commercial.call("PUT", `/v1/commercial/price-books/${encodeURIComponent(id)}/lines`, {
          sku: base.id,
          plan: p,
          unit_rate: parsed.value,
          unit_divisor: line.unit_divisor,
          included_quantity: line.included_quantity,
          minimum_amount: line.minimum_amount ?? null,
        });
      }
    },
    { invalidate: [COMMERCIAL_KEY], success: "Fees saved in the draft", onSuccess: () => setTyped({}) },
  );
  const publish = useCellMutation(
    (api) => api.commercial.call("POST", `/v1/commercial/price-books/${encodeURIComponent(id)}:approve`, {}),
    {
      onSuccess: () => {
        void qc.invalidateQueries({ queryKey: COMMERCIAL_KEY });
        setChecked(false);
      },
      success: "Prices published. Customers can now buy a plan",
    },
  );

  if (live || !draft) return null;
  const currency = draft.currency;
  const ready = readiness.data?.ready ?? false;
  return (
    <Card title="Publish your first prices" description="Customers cannot buy a plan until a price list is published. Check the fees, correct any that are wrong, then publish.">
      <div className="space-y-4">
        <Banner tone="info" title="What publishing does">
          It makes this price list (version {draft.version}) the one customers are charged from, in {currency}. A published list cannot be edited afterwards. To change a price later, use
          "Change a price" on this page, which saves a new version and keeps the old one.
        </Banner>
        <QueryView query={detail}>
          {() => (
            <div className="grid gap-4 sm:grid-cols-2">
              {plans.map((p) =>
                saved(p) === null ? null : (
                  <TextField
                    key={p}
                    label={`${planLabel(p)} monthly fee (${currency})`}
                    value={shown(p)}
                    onChange={(v) => {
                      setTyped((t) => ({ ...t, [p]: v }));
                      setChecked(false);
                    }}
                    inputMode="decimal"
                    description={p === "ENTERPRISE" ? "Shown to customers as a starting price. Enterprise is arranged by contract." : "What a company pays each month for this plan."}
                    errorMessage={typed[p] !== undefined && !parsedOf(p).ok ? (parsedOf(p) as { ok: false; error: string }).error : undefined}
                  />
                ),
              )}
            </div>
          )}
        </QueryView>
        {changed.length ? (
          <div className="flex items-center gap-3">
            <Button variant="secondary" isDisabled={!allValid || saveFees.isPending} onPress={() => saveFees.mutate(undefined)}>
              {saveFees.isPending ? "Saving…" : "Save the changed fees"}
            </Button>
            <span className="text-xs text-ink-subtle">Save your changes before you publish.</span>
          </div>
        ) : null}
        {saveFees.isError ? <ApiErrorView error={saveFees.error} title="The fees were not saved" onRetry={() => saveFees.reset()} /> : null}
        {readiness.data ? (
          <Banner tone={ready ? "ok" : "warn"} title={ready ? "This list is complete" : `This list is not complete: ${readiness.data.missing.length} price(s) missing`}>
            {ready ? (
              readiness.data.free.length ? `${readiness.data.free.length} line(s) are priced at zero, as free. Check that was meant.` : "Every plan has every price it needs."
            ) : (
              <>
                {readiness.data.missing.slice(0, 6).map((x) => `${x.plan} ${x.sku}`).join(", ")}
                {readiness.data.missing.length > 6 ? ` and ${readiness.data.missing.length - 6} more` : ""}. Add them under "Price books (advanced)", then come back here.
              </>
            )}
          </Banner>
        ) : null}
        {!single ? (
          <Banner tone="warn" title="A second operator must publish this">
            This cell asks for two people: the one who prepared the list cannot publish it. Ask a second operator to open this page and press Publish.
          </Banner>
        ) : null}
        <Checkbox isSelected={checked} onChange={setChecked}>
          I checked these fees. Customers will be charged these amounts.
        </Checkbox>
        <div className="flex items-center gap-3">
          <Button isDisabled={!ready || !checked || changed.length > 0 || publish.isPending} onPress={() => publish.mutate(undefined)}>
            {publish.isPending ? "Publishing…" : "Publish these prices"}
          </Button>
          {changed.length ? <span className="text-xs text-ink-subtle">Save your changed fees first.</span> : null}
        </div>
        {publish.isError ? <ApiErrorView error={publish.error} title="The prices were not published" onRetry={() => publish.reset()} /> : null}
      </div>
    </Card>
  );
}

function Checklist({ live, book }: { live: PriceBookSummary | undefined; book: PriceBookDetail | undefined }) {
  const checks = useMemo(() => setupChecklist(live, book?.lines ?? []), [live, book]);
  const ready = readyToSell(checks);
  return (
    <Card title="Is it ready for customers?" description="Customers can buy Infrastructure Starter and Professional online when every line below is a tick.">
      <ul className="space-y-2">
        {checks.map((c) => (
          <li key={c.id} className="flex items-start gap-2 text-sm">
            {c.ok ? <CheckCircle2 aria-hidden className="mt-0.5 size-4 shrink-0 text-ok-fg" /> : <Circle aria-hidden className="mt-0.5 size-4 shrink-0 text-ink-subtle" />}
            <span>
              <span className="font-medium text-ink">{c.label}.</span> <span className="text-ink-muted">{c.detail}</span>
              <span className="sr-only">{c.ok ? " Done." : " Not done yet."}</span>
            </span>
          </li>
        ))}
      </ul>
      <div className="mt-3" role="status">
        {ready ? (
          <Badge tone="ok">Ready: customers can buy a plan online</Badge>
        ) : (
          <Badge tone="warn">Not ready yet: finish the lines without a tick</Badge>
        )}
      </div>
    </Card>
  );
}

function WhatYouCharge({ live, book }: { live: PriceBookSummary | undefined; book: PriceBookDetail | undefined }) {
  if (!live || !book) {
    return (
      <Banner tone="warn" title="There are no published prices yet">
        Publish the first prices in the card above. After that you can change each price here.
      </Banner>
    );
  }
  const plans = ["DEVELOPER", ...SELF_SERVE_PLANS, "ENTERPRISE"];
  const base = PRICE_ITEMS[0]!;
  const usage = PRICE_ITEMS.slice(1).filter((i) => book.lines.some((l) => l.sku === i.id));
  return (
    <Card title="What customers pay today" description={`Price list version ${live.version}, in ${live.currency}. The same in every region.`} padded={false}>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <caption className="sr-only">Monthly plan fee by plan</caption>
          <thead>
            <tr className="border-b border-border text-left text-xs uppercase text-ink-subtle">
              <th scope="col" className="px-4 py-2">
                Plan
              </th>
              <th scope="col" className="px-4 py-2">
                Monthly fee
              </th>
            </tr>
          </thead>
          <tbody>
            {plans.map((p) => {
              const fee = lineOf(book.lines, base.id, p);
              return (
                <tr key={p} className="border-b border-border last:border-0">
                  <th scope="row" className="px-4 py-2 text-left font-medium">
                    {planLabel(p)}
                  </th>
                  <td className="px-4 py-2 tabular-nums">
                    {fee ? (Number(fee.unit_rate) === 0 ? "Free" : `${p === "ENTERPRISE" ? "From " : ""}${priceText(fee.unit_rate, live.currency)} per month`) : "—"}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {usage.length ? (
        <details className="border-t border-border">
          <summary className="cursor-pointer px-4 py-3 text-sm font-medium text-brand-700">Show what customers pay above what their plan includes</summary>
          <div className="overflow-x-auto px-4 pb-4">
            <table className="w-full text-sm">
              <caption className="sr-only">Usage rates above the included amounts, by plan</caption>
              <thead>
                <tr className="border-b border-border text-left text-xs uppercase text-ink-subtle">
                  <th scope="col" className="py-2">
                    Item
                  </th>
                  {SELF_SERVE_PLANS.map((p) => (
                    <th key={p} scope="col" className="py-2 text-right">
                      {PLAN_LABEL[p]}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {usage.map((i) => (
                  <tr key={i.id} className="border-b border-border last:border-0">
                    <th scope="row" className="py-2 text-left font-normal">
                      {i.label} <span className="text-ink-subtle">({i.per})</span>
                    </th>
                    {SELF_SERVE_PLANS.map((p) => {
                      const l = lineOf(book.lines, i.id, p);
                      return (
                        <td key={p} className="py-2 text-right tabular-nums">
                          {l ? priceText(l.unit_rate, live.currency) : "—"}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      ) : null}
    </Card>
  );
}

function ChangePrice({ live, book }: { live: PriceBookSummary | undefined; book: PriceBookDetail | undefined }) {
  const direct = useDirectMode();
  const single = useSingleApprover();
  const qc = useQueryClient();
  const [itemId, setItemId] = useState<PriceItemId>("ZID-BASE");
  const [plan, setPlan] = useState<string | null>(null);
  const [amount, setAmount] = useState("");
  const [understood, setUnderstood] = useState(false);
  const [done, setDone] = useState<string | null>(null);

  const item = itemById(itemId)!;
  const currency = live?.currency ?? "USD";
  const planOptions = item.plans
    .filter((p) => !book || lineOf(book.lines, item.id, p))
    .map((p) => ({ id: p, label: planLabel(p) }));
  const current = plan && book ? (lineOf(book.lines, item.id, plan)?.unit_rate ?? null) : null;
  const parsed = amount.trim() === "" ? null : parseAmount(amount, item);
  const valid = plan !== null && parsed?.ok === true;
  const swing = valid && parsed?.ok ? bigChange(current, parsed.value) : null;
  const same = valid && parsed?.ok && current !== null && Number(current) === Number(parsed.value);

  const save = useCellMutation(
    (api, v: { plan: string; item: string; amount: string }) => api.commercial.call("POST", "/v1/commercial/plan-prices", v),
    {
      onSuccess: (r, v) => {
        void qc.invalidateQueries({ queryKey: COMMERCIAL_KEY });
        const waiting = r.awaiting_approval === true;
        setDone(
          waiting
            ? `${changeSentence(itemById(v.item)!, v.plan, current, v.amount, currency)} It is saved as a draft and goes live when a second operator approves it.`
            : `${changeSentence(itemById(v.item)!, v.plan, current, v.amount, currency)} It is live now for new purchases.`,
        );
        setAmount("");
        setUnderstood(false);
      },
    },
  );

  if (!live || !book) return null;
  return (
    <Card title="Change a price" description="Choose what to change, choose the plan, then type the new price.">
      <form
        className="space-y-4"
        aria-label="Change a price"
        onSubmit={(e) => {
          e.preventDefault();
          if (valid && parsed?.ok && plan) save.mutate({ plan, item: item.id, amount: parsed.value });
        }}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Select
            label="1. What do you want to change?"
            options={PRICE_ITEMS.filter((i) => book.lines.some((l) => l.sku === i.id)).map((i) => ({ id: i.id, label: i.label }))}
            value={itemId}
            onChange={(v) => {
              setItemId(v as PriceItemId);
              setPlan(null);
              setDone(null);
            }}
            description={item.help}
          />
          <Select
            label="2. Which plan?"
            options={planOptions}
            value={plan}
            onChange={(v) => {
              setPlan(v);
              setDone(null);
            }}
            description="Developer is always free, so it is not in the list."
          />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField
            label={`3. New price (${currency}, ${item.per})`}
            value={amount}
            onChange={(v) => {
              setAmount(v);
              setDone(null);
            }}
            inputMode="decimal"
            placeholder={item.id === "ZID-BASE" ? "for example 349" : "for example 0.015"}
            description={item.decimals === 2 ? "Type the amount yourself. Up to two decimals." : "Type the amount yourself. Small decimals such as 0.015 are kept exactly."}
            errorMessage={parsed && !parsed.ok ? parsed.error : undefined}
          />
          <div className="rounded-md border border-border bg-surface-sunken p-3 text-sm" aria-live="polite">
            <p className="text-xs uppercase text-ink-subtle">Today</p>
            <p className="mt-1 font-medium text-ink">
              {plan === null ? "Choose a plan to see its current price." : current === null ? "No price set yet." : `${priceText(current, currency)} ${item.per}`}
            </p>
          </div>
        </div>

        {valid && parsed?.ok && plan ? (
          <div className="space-y-3" aria-live="polite">
            <Banner tone="info" title="What will happen">
              {changeSentence(item, plan, current, parsed.value, currency)} This is the same in every region and applies to new purchases only. Companies that already have the plan keep
              the price they signed.{" "}
              {direct ? "You approve it yourself, so it goes live as soon as you save." : single ? "You approve it yourself in the next step, then it goes live." : "A second operator must approve it before it goes live."}
            </Banner>
            {same ? <Banner tone="warn" title="This is the same as today's price">Nothing would change.</Banner> : null}
            {swing === "much-higher" ? (
              <Banner tone="warn" title="This is more than double today's price">
                Check the amount for an extra digit before you save.
              </Banner>
            ) : null}
            {swing === "much-lower" ? (
              <Banner tone="warn" title="This is less than half of today's price">
                Check the amount for a missing digit before you save.
              </Banner>
            ) : null}
            <Checkbox isSelected={understood} onChange={setUnderstood}>
              I checked the amount and I understand it applies to new purchases.
            </Checkbox>
          </div>
        ) : null}

        <div className="flex items-center gap-3">
          <Button type="submit" isDisabled={!valid || !understood || Boolean(same) || save.isPending}>
            {save.isPending ? "Saving…" : "Save price"}
          </Button>
          {!valid ? <span className="text-xs text-ink-subtle">Choose a plan and type a valid amount to continue.</span> : null}
        </div>
        {done ? (
          <Banner tone="ok" title="Price saved">
            {done}
          </Banner>
        ) : null}
        {save.isError ? <ApiErrorView error={save.error} title="The price was not saved" onRetry={() => save.reset()} /> : null}
      </form>
    </Card>
  );
}
