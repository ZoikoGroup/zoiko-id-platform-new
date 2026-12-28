"use client";

import { useQueryClient } from "@tanstack/react-query";
import type { VerifyPlanOffer, VerifyPlanPrice } from "@zoiko/api-client";
import { Banner, Button, Card, Checkbox, Dialog, TextField } from "@zoiko/ui";
import { Building2, Check, CreditCard, KeyRound, Lock, ShieldCheck, Users, type LucideIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { ApiErrorView, QueryView, useCellMutation, useCellQuery } from "@/lib/cell";

import { Pill } from "@/features/command-center/parts";

import { BILLING_KEY } from "../billing/shared";
import { breakEvenChecks, buyNotice, detailsProblem, moneyText, planState, sampleMonth } from "./verify-plan-logic";

const KEY = ["admin", "verify-api", "plan"];

/** Buying a plan: the exact minimum due now, then Stripe's own page. The plan switches on only after Stripe confirms exactly that payment, never because this page was reached.
 * The buyer must tick that they authorise the charge; nothing is pre-ticked. */
function BuyDialog({ plan, needsDetails, billingName, suggestedName, country, onClose }: { plan: VerifyPlanPrice; needsDetails: boolean; billingName: string | null; suggestedName: string | null; country: string | null; onClose: () => void }) {
  const [agreed, setAgreed] = useState(false);
  const [typedName, setLegalName] = useState<string | null>(null);
  const legalName = typedName ?? suggestedName ?? ""; // filled from the company record, and editable
  const problem = needsDetails ? detailsProblem(legalName, country ?? "") : null;
  const total = plan.total;
  const buy = useCellMutation(
    (api) =>
      api.verifyApi.buyPlan(plan.tier, {
        expected_charge: plan.charge,
        expected_minimum: plan.minimum_monthly,
        expected_currency: plan.currency,
        ...(needsDetails ? { legal_name: legalName.trim(), country: country ?? "" } : {}),
      }),
    {
      invalidate: [KEY],
      onSuccess: (r) => {
        if (r.url) window.location.assign(r.url);
        else onClose();
      },
    },
  );
  return (
    <Dialog
      isOpen
      onOpenChange={(open) => !open && !buy.isPending && onClose()}
      title={`Choose the ${plan.name} plan`}
      description="You pay the monthly minimum now, on Stripe's secure page. Your plan switches on only after Stripe confirms the payment."
      footer={
        <>
          <Button variant="secondary" isDisabled={buy.isPending} onPress={onClose}>
            Cancel
          </Button>
          <Button pending={buy.isPending} isDisabled={!agreed || Boolean(problem) || total === null} icon={<CreditCard aria-hidden className="size-4" />} onPress={() => buy.mutate(undefined)}>
            {total === null ? "Cannot be bought online" : `Pay ${moneyText(total, plan.currency)} on Stripe`}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <section aria-label="What you pay" className="rounded-md border border-border bg-surface-sunken p-3 text-sm">
          <p className="flex items-baseline justify-between gap-3">
            <span className="font-medium text-ink">Due today</span>
            <span className="text-xl font-semibold tabular-nums text-ink">{total === null ? "Ask our team" : moneyText(total, plan.currency)}</span>
          </p>
          <p className="mt-1 text-xs text-ink-muted">{total === null ? "Tax is not set up for your country yet, so this plan cannot be bought online." : `${moneyText(plan.minimum_monthly, plan.currency)} plus ${moneyText(plan.tax_amount ?? "0", plan.currency)} (${plan.tax_label}).`}</p>
          <p className="mt-1 text-xs text-ink-muted">
            This is the {plan.name} monthly minimum. Each completed check costs {moneyText(plan.charge, plan.currency)}. If your checks in a month come to more than the minimum, the difference is
            settled monthly. Tax is added to those monthly amounts too.
          </p>
        </section>
        {needsDetails ? (
          <TextField label="Company legal name" description="The company the invoice is issued to." value={legalName} onChange={setLegalName} />
        ) : (
          <p className="text-xs text-ink-muted">Invoiced to {billingName}.</p>
        )}
        <Checkbox isSelected={agreed} onChange={setAgreed}>
          I authorise this charge of {moneyText(total ?? plan.minimum_monthly, plan.currency)}.
        </Checkbox>
        {buy.error ? <ApiErrorView error={buy.error} title="Nothing was charged" /> : null}
      </div>
    </Dialog>
  );
}

/** One colour per plan position, so a plan keeps its colour on the compare cards and on its own card. */
const ACCENT = [
  { border: "border-brand-500", top: "border-t-brand-500", bar: "bg-brand-500", tile: "bg-brand-600 text-on-brand" },
  { border: "border-info-solid", top: "border-t-info-solid", bar: "bg-info-solid", tile: "bg-info-solid text-white" },
  { border: "border-ink", top: "border-t-ink", bar: "bg-ink", tile: "bg-ink text-canvas" },
] as const;
const accent = (i: number) => ACCENT[i % ACCENT.length]!;
const PLAN_ICON = [KeyRound, Building2, ShieldCheck] as const;

/** The plan the company has, or the state of having none, as the dark banner under the page header. Everything in it is the company's own plan record. */
export function PlanHero({ offer }: { offer: VerifyPlanOffer }) {
  const a = offer.active;
  if (offer.unlimited) {
    return (
      <section aria-label="Your plan" className="rounded-2xl bg-gradient-to-br from-[#0a1b33] via-[#0c2748] to-[#123764] p-6 text-white shadow-card sm:p-8">
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-info-solid">Your plan</p>
        <h2 className="mt-2 font-display text-3xl font-bold">Unlimited</h2>
        <p className="mt-2 text-sm text-white/75">Zoiko has given your company unlimited identity verification. There is nothing to pay.</p>
      </section>
    );
  }
  if (!a) {
    return (
      <section aria-label="Your plan" className="rounded-2xl bg-gradient-to-br from-[#0a1b33] via-[#0c2748] to-[#123764] p-6 text-white shadow-card sm:p-8">
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-info-solid">Your plan</p>
        <h2 className="mt-2 font-display text-3xl font-bold">No plan yet</h2>
        <p className="mt-2 text-sm text-white/75">You have not chosen a plan yet. Pick one below and pay its monthly minimum to start.</p>
      </section>
    );
  }
  const since = a.activated_at ? `On since ${formatWhen(a.activated_at)}. ` : "";
  const agreed = "A later price change does not alter what you agreed.";
  const money = (v: string) => moneyText(v, a.currency);
  const be = breakEvenChecks(a);
  return (
    <section aria-label="Your plan" className="space-y-4 rounded-2xl bg-gradient-to-br from-[#0a1b33] via-[#0c2748] to-[#123764] p-6 text-white shadow-card sm:p-8">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-info-solid">Your plan</p>
          <h2 className="mt-2 font-display text-3xl font-bold sm:text-4xl">{a.name}</h2>
        </div>
        <ul className="flex flex-wrap gap-2 text-sm font-medium">
          <li className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-white/20 bg-white/5 px-3"><Check aria-hidden className="size-4 text-ok-solid" />Current plan</li>
          <li className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-white/20 bg-white/5 px-3"><Lock aria-hidden className="size-4 text-ok-solid" />Price as agreed</li>
        </ul>
      </div>
      <p className="text-sm text-white/80">{since}{agreed}</p>
      <dl className="grid gap-3 md:grid-cols-3">
        <div className="rounded-xl border border-white/10 bg-white/5 px-5 py-4"><dd className="font-display text-3xl font-bold tabular">{money(a.charge)}</dd><dt className="mt-1 text-sm text-white/80">per completed check</dt></div>
        <div className="rounded-xl border border-white/10 bg-white/5 px-5 py-4"><dd className="font-display text-3xl font-bold tabular">{money(a.minimum_monthly)}</dd><dt className="mt-1 text-sm text-white/80">monthly minimum</dt></div>
        {be > 0 ? <div className="rounded-xl border border-white/10 bg-white/5 px-5 py-4"><dd className="font-display text-3xl font-bold tabular">{be.toLocaleString()}</dd><dt className="mt-1 text-sm text-white/80">checks a month, then you pay by the check</dt></div> : null}
      </dl>
      <div className="grid gap-4 rounded-2xl bg-gradient-to-r from-[#0f6f86] to-[#0f4f7a] p-5 sm:p-6 lg:grid-cols-[1.4fr_1fr] lg:items-center">
        <div>
          <p className="font-display text-xl font-bold leading-snug">You are on {a.name}: {money(a.charge)} per completed check, {money(a.minimum_monthly)} monthly minimum.</p>
          <p className="mt-2 text-sm text-white/80">{agreed} A plan changes only after Stripe confirms your payment.</p>
        </div>
        <dl className="grid grid-cols-2 gap-3">
          <div className="rounded-xl border border-white/20 bg-white/10 px-4 py-3"><dd className="font-display text-2xl font-bold tabular">{money(a.charge)}</dd><dt className="mt-1 flex items-center gap-1.5 text-xs text-white/85"><CreditCard aria-hidden className="size-3.5" />Per completed check</dt></div>
          <div className="rounded-xl border border-white/20 bg-white/10 px-4 py-3"><dd className="font-display text-2xl font-bold tabular">{money(a.minimum_monthly)}</dd><dt className="mt-1 flex items-center gap-1.5 text-xs text-white/85"><Lock aria-hidden className="size-3.5" />Monthly minimum</dt></div>
        </dl>
      </div>
    </section>
  );
}

const formatWhen = (iso: string): string => new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });

/** The chips under the page title: the plan the company is on and the promise about price changes. Nothing when there is no plan. */
export function planChips(offer: VerifyPlanOffer): { icon: "plan" | "lock"; text: string }[] {
  const a = offer.active;
  if (offer.unlimited) return [{ icon: "plan", text: "Unlimited" }];
  if (!a) return [];
  return [
    { icon: "plan", text: `${a.name}${a.activated_at ? ` · on since ${formatWhen(a.activated_at)}` : ""}` },
    { icon: "lock", text: "A later price change does not alter what you agreed" },
  ];
}

/** The plans' offer, shared by the page header, the banner and the plan list, so they always agree. */
export function usePlanOffer(enabled = true, country = "") {
  return useCellQuery([...KEY, country], (api) => api.verifyApi.plan(country || undefined), { enabled, keepPrevious: true });
}

/** What each plan would cost for a month at a volume you pick. An estimate from the prices on this page only; Stripe confirms what is charged. */
function Compare({ plans }: { plans: VerifyPlanPrice[] }) {
  const [checks, setChecks] = useState(100);
  const rows = plans.map((p, i) => ({ p, i, m: sampleMonth(p, checks) }));
  if (!rows.length) return null;
  const lowest = rows.reduce((a, b) => (Number(b.m.total) < Number(a.m.total) ? b : a), rows[0]!);
  const max = Math.max(1, ...rows.map((r) => Number(r.m.total)));
  return (
    <Card title="Compare at your volume" description="Move the slider to see what each plan would cost for a month" icon={CreditCard}>
      <label className="block text-sm font-semibold text-ink">
        Completed checks a month: <span className="tabular">{checks.toLocaleString()}</span>
        <input type="range" min={0} max={5000} step={50} value={checks} onChange={(e) => setChecks(Number(e.target.value))} className="mt-3 block h-3 w-full cursor-pointer accent-brand-600" />
      </label>
      <div className="mt-5 grid gap-4 md:grid-cols-3">
        {rows.map(({ p, i, m }) => {
          const best = p === lowest.p;
          const ac = accent(i);
          return (
            <div key={p.tier} className={`rounded-2xl border-2 border-t-4 bg-surface p-4 ${best ? "border-ok-solid" : ac.border}`}>
              <p className="flex flex-wrap items-center gap-2 font-semibold text-ink">
                {p.name}
                {best ? <Pill tone="ok" icon={Check}>Lowest at this volume</Pill> : null}
              </p>
              <p className="mt-2 font-display text-3xl font-bold tabular text-ink">{moneyText(m.total, p.currency)}</p>
              <div aria-hidden="true" className="mt-3 h-2.5 rounded-full bg-sunken">
                <div className={`h-2.5 rounded-full ${ac.bar}`} style={{ width: `${(Number(m.total) / max) * 100}%` }} />
              </div>
              <p className="mt-3 text-sm text-ink-muted">
                {m.minimumApplied ? "Paying the monthly minimum" : "Paying by the check"} · {moneyText(p.charge, p.currency)} per check, {moneyText(p.minimum_monthly, p.currency)} minimum
              </p>
            </div>
          );
        })}
      </div>
      <p className="mt-4 text-sm text-ink-muted">Estimate from the prices on this page: you pay the larger of the monthly minimum and checks × price. Stripe confirms what you are charged.</p>
    </Card>
  );
}

function PlanCard({ plan, index, state, notice, onBuy }: { plan: VerifyPlanPrice; index: number; state: ReturnType<typeof planState>; notice: string | null; onBuy: () => void }) {
  const small = sampleMonth(plan, 100);
  const big = sampleMonth(plan, 1000);
  const ac = accent(index);
  const Icon = PLAN_ICON[index % PLAN_ICON.length]!;
  return (
    <article aria-label={`${plan.name} plan`} className={`flex flex-col rounded-2xl border border-t-4 bg-surface p-5 shadow-card ${state === "current" ? `border-2 ${ac.border}` : `border-border ${ac.top}`}`}>
      <header className="flex items-center gap-3">
        <span aria-hidden className={`flex size-9 items-center justify-center rounded-lg ${ac.tile}`}><Icon className="size-5" /></span>
        <h3 className="text-lg font-semibold text-ink">{plan.name}</h3>
      </header>
      <p className="mt-4 font-display text-4xl font-bold tabular text-ink">{moneyText(plan.charge, plan.currency)}</p>
      <p className="text-sm text-ink-muted">per completed check</p>
      <p className="mt-3 rounded-lg bg-sunken px-3 py-2 text-sm text-ink-muted">
        <span className="font-semibold text-ink">{moneyText(plan.minimum_monthly, plan.currency)} monthly minimum</span>
      </p>
      <ul className="mt-4 flex-1 space-y-3 border-t border-border pt-4 text-sm break-words">
        <li className="flex items-start gap-2">
          <Check aria-hidden className="mt-0.5 size-4 shrink-0 text-ok-fg" />
          <span className="text-ink">
            100 checks a month: <span className="font-semibold">{moneyText(small.total, plan.currency)}</span>
            {small.minimumApplied ? " (the minimum)" : ""}
          </span>
        </li>
        <li className="flex items-start gap-2">
          <Check aria-hidden className="mt-0.5 size-4 shrink-0 text-ok-fg" />
          <span className="text-ink">
            1,000 checks a month: <span className="font-semibold">{moneyText(big.total, plan.currency)}</span>
          </span>
        </li>
        <li className="flex items-start gap-2">
          <Check aria-hidden className="mt-0.5 size-4 shrink-0 text-ok-fg" />
          <span className="text-ink">Above {breakEvenChecks(plan)} checks a month you pay by the check.</span>
        </li>
      </ul>
      <div className="mt-5">
        {state === "current" ? (
          <p className="rounded-lg bg-ok-bg px-3 py-2.5 text-center text-sm font-semibold text-ok-fg">This is your current plan</p>
        ) : notice === null ? (
          <Button className="w-full" variant="primary" onPress={onBuy}>
            Choose {plan.name}
          </Button>
        ) : (
          <p className="text-center text-xs text-ink-muted">{notice}</p>
        )}
      </div>
    </article>
  );
}

/** The identity-verification plans: Essentials, Business and Advanced, each a price per completed check with a monthly minimum paid up front on Stripe. Enterprise is agreed with the
 * team. A plan switches on only when Stripe confirms the payment; this page only starts it and asks the cell to check. */
export function VerifyPlanSection() {
  const qc = useQueryClient();
  const [country, setCountry] = useState("");
  const offer = usePlanOffer(true, /^[A-Z]{2}$/.test(country) ? country : "");
  const access = useCellQuery([...BILLING_KEY, "access"], (api) => api.billing.access());
  const [choosing, setChoosing] = useState<VerifyPlanPrice | null>(null);
  const returned = useRef(false);
  const confirm = useCellMutation((api, v: { subscription_id?: string; session_id?: string }) => api.verifyApi.confirmPlan(v), { invalidate: [KEY] });
  const mayPay = !access.data?.enforced || access.data.permissions.includes("billing.payment.initiate");

  // Stripe returns to /verify-api?verifyplan=paid&sub=...&session_id=cs_...: ask the cell to check once, then tidy the address.
  useEffect(() => {
    if (returned.current || !offer.data) return;
    const url = new URL(window.location.href);
    const sub = url.searchParams.get("sub");
    const sessionId = url.searchParams.get("session_id");
    if (url.searchParams.get("verifyplan") === "paid" && sub && sessionId) {
      returned.current = true;
      confirm.mutate(
        { subscription_id: sub, session_id: sessionId },
        {
          onSettled: () => {
            for (const k of ["verifyplan", "sub", "session_id"]) url.searchParams.delete(k);
            window.history.replaceState(null, "", url.pathname + (url.search || ""));
            void qc.invalidateQueries({ queryKey: KEY });
          },
        },
      );
      return;
    }
    // Opened without Stripe's return (the browser was closed, or the redirect never arrived): a plan still waiting for payment is checked once, so a payment already made at Stripe is found.
    if (offer.data.waiting?.subscription_id) {
      returned.current = true;
      confirm.mutate({ subscription_id: offer.data.waiting.subscription_id });
    }
  }, [offer.data, confirm, qc]);

  const cancelled = typeof window !== "undefined" && new URLSearchParams(window.location.search).get("verifyplan") === "cancelled";
  return (
    <div className="space-y-5">
      {confirm.isPending ? (
        <Banner tone="info" title="Payment verification in progress">
          <span role="status">We are confirming your payment with Stripe. Your plan switches on only once that is done. Please keep this page open.</span>
        </Banner>
      ) : null}
      {confirm.data?.activated ? (
        <Banner tone="ok" title={`Your ${confirm.data.subscription?.name ?? ""} plan is on`}>
          Stripe confirmed your payment.
        </Banner>
      ) : null}
      {confirm.data && !confirm.data.activated ? (
        <Banner tone="warn" title="Your plan is not on yet">
          {confirm.data.reason ?? "Stripe has not confirmed the payment."} Nothing changes until it does.
        </Banner>
      ) : null}
      {confirm.error ? <ApiErrorView error={confirm.error} title="The payment could not be checked" onRetry={() => confirm.reset()} /> : null}
      {cancelled && !confirm.data ? (
        <Banner tone="info" title="You did not pay">
          Nothing was charged and your plan has not changed.
        </Banner>
      ) : null}
      <QueryView query={offer} loadingRows={2}>
        {(d) => {
          if (d.unlimited) {
            return (
              <Banner tone="ok" title="Unlimited identity verification">
                Your company has unlimited identity verification, so there is no plan to buy. Your usage and results are shown as usual.
              </Banner>
            );
          }
          const others = d.plans.filter((p) => p.tier !== d.active?.tier).map((p) => p.name);
          const pick = others.length ? `Pick ${others.join(" or ")} below, or compare costs first.` : "Compare costs below.";
          const steps: { icon: LucideIcon; tint: string; title: string; text: string }[] = [
            { icon: CreditCard, tint: "bg-brand-50 text-brand-600", title: "1 · Choose a plan", text: pick },
            { icon: Lock, tint: "bg-info-bg text-info-fg", title: "2 · Stripe confirms your payment", text: "You pay the monthly minimum now. Checks above the minimum are settled monthly." },
            { icon: Check, tint: "bg-ok-bg text-ok-fg", title: "3 · Your plan changes", text: "A plan changes only after Stripe confirms your payment." },
          ];
          return (
            <>
              {d.waiting && !confirm.isPending ? (
                <Banner tone="info" title={`A ${d.waiting.name} payment is waiting`}>
                  <div className="flex flex-wrap items-center gap-3">
                    <span>If you already paid on Stripe, check it now. Your plan changes only once Stripe confirms.</span>
                    <Button size="sm" variant="secondary" onPress={() => confirm.mutate({ subscription_id: d.waiting!.subscription_id })}>
                      Check the payment
                    </Button>
                  </div>
                </Banner>
              ) : null}
              <ol className="grid gap-4 md:grid-cols-3" aria-label="How a plan changes">
                {steps.map((s) => (
                  <li key={s.title} className="flex items-start gap-4 rounded-2xl border border-border bg-surface p-4 shadow-card">
                    <span aria-hidden className={`flex size-11 shrink-0 items-center justify-center rounded-xl ${s.tint}`}><s.icon className="size-5" /></span>
                    <div>
                      <p className="font-semibold text-ink">{s.title}</p>
                      <p className="mt-1 text-sm text-ink-muted">{s.text}</p>
                    </div>
                  </li>
                ))}
              </ol>
              <Compare plans={d.plans} />
              <section aria-label="Choose a plan" className="space-y-4">
                <h2 className="font-display text-xl font-bold text-ink">Choose a plan</h2>
                {d.needs_billing_details && !d.country_known ? (
                  <div className="max-w-xs">
                    <TextField label="Company country" description="Two letters, for example GB or IN. Prices and tax follow it." value={country} onChange={(v) => setCountry(v.trim().toUpperCase().slice(0, 2).replace("UK", "GB"))} />
                  </div>
                ) : null}
                {d.plans.length === 0 ? <p className="text-sm text-ink-muted">There is no published price for your country yet. Ask our team for a quote.</p> : null}
                <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4 [&>article]:min-w-0">
                  {d.plans.map((p, i) => {
                    const state = planState(p, d.active);
                    const notice = buyNotice(state, d.purchase_enabled, mayPay) ?? (d.needs_billing_details && !d.country ? "Enter your company country above to see your price and buy." : null);
                    return <PlanCard key={p.tier} plan={p} index={i} state={state} notice={notice} onBuy={() => setChoosing(p)} />;
                  })}
                  <article aria-label="Enterprise plan" className="flex flex-col rounded-2xl border border-border bg-surface p-5 shadow-card">
                    <header className="flex items-center gap-3">
                      <span aria-hidden className="flex size-9 items-center justify-center rounded-lg bg-sunken text-ink-muted"><Users className="size-5" /></span>
                      <h3 className="text-lg font-semibold text-ink">{d.enterprise.name}</h3>
                    </header>
                    <p className="mt-4 font-display text-3xl font-bold leading-tight text-ink">Priced by agreement</p>
                    <p className="mt-5 rounded-lg bg-sunken px-3 py-2 text-sm font-semibold text-ink">For high volumes or special terms.</p>
                    <p className="mt-4 border-t border-border pt-4 text-sm text-ink-muted">It is arranged with our team and has no price on this page.</p>
                  </article>
                </div>
              </section>
              {d.settlements.length ? (
                <Card title="Monthly settlements" description="What each ended month came to beyond the minimum you paid up front, and how it was charged." icon={CreditCard}>
                  <ul className="space-y-2 text-sm">
                    {d.settlements.map((s) => (
                      <li key={s.settlement_id} className="flex flex-wrap items-center gap-x-4 gap-y-1">
                        <span className="font-semibold text-ink">{s.month}</span>
                        <span className="text-ink-muted">{s.checks} completed checks</span>
                        <span className="tabular-nums text-ink-muted">charged {moneyText(s.amount_due, s.currency)}
                          {Number(s.tax_amount) > 0 ? ` plus ${moneyText(s.tax_amount, s.currency)} tax` : ""}
                        </span>
                        <Pill tone={s.status === "PAID" ? "ok" : s.status === "NOTHING_DUE" ? "info" : "danger"}>
                          {s.status === "PAID" ? "Charged" : s.status === "NOTHING_DUE" ? "Nothing to charge" : "Charge failed, we will try again"}
                        </Pill>
                      </li>
                    ))}
                  </ul>
                </Card>
              ) : null}
              {choosing ? <BuyDialog plan={choosing} needsDetails={d.needs_billing_details} billingName={d.billing_name} suggestedName={d.suggested_legal_name} country={d.country} onClose={() => setChoosing(null)} /> : null}
            </>
          );
        }}
      </QueryView>
    </div>
  );
}
