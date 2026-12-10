"use client";

import { useQueryClient } from "@tanstack/react-query";
import type { VerifyPlanPrice } from "@zoiko/api-client";
import { Badge, Banner, Button, Card, Checkbox, DateTime, Dialog, TextField } from "@zoiko/ui";
import { Check, CreditCard } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Hero } from "@/features/command-center/parts";
import { ApiErrorView, QueryView, useCellMutation, useCellQuery } from "@/lib/cell";

import { BILLING_KEY } from "../billing/shared";
import { breakEvenChecks, buyNotice, detailsProblem, moneyText, planState, sampleMonth } from "./verify-plan-logic";

const KEY = ["admin", "verify-api", "plan"];

/** Buying a plan: the exact minimum due now, then Stripe's own page. The plan switches on only after Stripe confirms exactly that payment, never because this page was reached.
 * The buyer must tick that they authorise the charge; nothing is pre-ticked. */
function BuyDialog({ plan, needsDetails, billingName, onClose }: { plan: VerifyPlanPrice; needsDetails: boolean; billingName: string | null; onClose: () => void }) {
  const [agreed, setAgreed] = useState(false);
  const [legalName, setLegalName] = useState("");
  const [country, setCountry] = useState("");
  const problem = needsDetails ? detailsProblem(legalName, country) : null;
  const buy = useCellMutation(
    (api) =>
      api.verifyApi.buyPlan(plan.tier, {
        expected_charge: plan.charge,
        expected_minimum: plan.minimum_monthly,
        expected_currency: plan.currency,
        ...(needsDetails ? { legal_name: legalName.trim(), country: country.trim().toUpperCase() } : {}),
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
          <Button pending={buy.isPending} isDisabled={!agreed || Boolean(problem)} icon={<CreditCard aria-hidden className="size-4" />} onPress={() => buy.mutate(undefined)}>
            Pay {moneyText(plan.minimum_monthly, plan.currency)} on Stripe
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <section aria-label="What you pay" className="rounded-md border border-border bg-surface-sunken p-3 text-sm">
          <p className="flex items-baseline justify-between gap-3">
            <span className="font-medium text-ink">Due today</span>
            <span className="text-xl font-semibold tabular-nums text-ink">{moneyText(plan.minimum_monthly, plan.currency)}</span>
          </p>
          <p className="mt-1 text-xs text-ink-muted">
            This is the {plan.name} monthly minimum. Each completed check costs {moneyText(plan.charge, plan.currency)}. If your checks in a month come to more than the minimum, the difference is
            settled monthly. Tax is added where it applies and shown on Stripe's page before you pay.
          </p>
        </section>
        {needsDetails ? (
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <TextField label="Company legal name" description="The company the invoice is issued to." value={legalName} onChange={setLegalName} />
            </div>
            <TextField label="Country" description="Two letters, for example GB." value={country} onChange={setCountry} />
          </div>
        ) : (
          <p className="text-xs text-ink-muted">Invoiced to {billingName}.</p>
        )}
        <Checkbox isSelected={agreed} onChange={setAgreed}>
          I authorise this charge of {moneyText(plan.minimum_monthly, plan.currency)}.
        </Checkbox>
        {buy.error ? <ApiErrorView error={buy.error} title="Nothing was charged" /> : null}
      </div>
    </Dialog>
  );
}

/** What each plan would cost for a month at a volume you pick. An estimate from the prices on this page only; Stripe confirms what is charged. */
function Compare({ plans }: { plans: VerifyPlanPrice[] }) {
  const [checks, setChecks] = useState(100);
  const rows = plans.map((p) => ({ p, m: sampleMonth(p, checks) }));
  const lowest = rows.reduce((a, b) => (Number(b.m.total) < Number(a.m.total) ? b : a), rows[0]!);
  const max = Math.max(1, ...rows.map((r) => Number(r.m.total)));
  if (!rows.length) return null;
  return (
    <Card className="rounded-2xl shadow-sm" title="Compare at your volume" description="Move the slider to see what each plan would cost for a month">
      <label className="block text-sm font-medium text-ink">
        Completed checks a month: <span className="tabular">{checks.toLocaleString()}</span>
        <input type="range" min={0} max={5000} step={50} value={checks} onChange={(e) => setChecks(Number(e.target.value))} className="mt-2 block w-full" />
      </label>
      <div className="mt-4 grid gap-3 md:grid-cols-3">
        {rows.map(({ p, m }) => (
          <div key={p.tier} className={`rounded-xl border border-t-4 bg-surface p-4 shadow-sm ${p === lowest.p ? "border-ok-solid border-t-ok-solid" : "border-border border-t-brand-500"}`}>
            <p className="flex flex-wrap items-center gap-2 font-medium text-ink">{p.name}{p === lowest.p ? <Badge tone="ok" size="xs">Lowest at this volume</Badge> : null}</p>
            <p className="mt-1 text-2xl font-semibold tabular text-ink">{moneyText(m.total, p.currency)}</p>
            <div aria-hidden="true" className="mt-2 h-2 rounded-full bg-sunken"><div className="h-2 rounded-full bg-brand-500" style={{ width: `${(Number(m.total) / max) * 100}%` }} /></div>
            <p className="mt-2 text-xs text-ink-muted">{m.minimumApplied ? "Paying the monthly minimum" : "Paying by the check"} · {moneyText(p.charge, p.currency)} per check, {moneyText(p.minimum_monthly, p.currency)} minimum</p>
          </div>
        ))}
      </div>
      <p className="mt-3 text-xs text-ink-muted">Estimate from the prices on this page: you pay the larger of the monthly minimum and checks × price. Stripe confirms what you are charged.</p>
    </Card>
  );
}

function PlanCard({ plan, state, notice, onBuy }: { plan: VerifyPlanPrice; state: ReturnType<typeof planState>; notice: string | null; onBuy: () => void }) {
  const small = sampleMonth(plan, 100);
  const big = sampleMonth(plan, 1000);
  return (
    <article aria-label={`${plan.name} plan`} className={`flex flex-col rounded-2xl border border-t-4 bg-surface p-5 shadow-sm ${state === "current" ? "border-brand-600 ring-2 ring-brand-600/20" : "border-border border-t-brand-500"}`}>
      <header className="flex items-start justify-between gap-2">
        <h3 className="text-lg font-semibold text-ink">{plan.name}</h3>
        {state === "current" ? <Badge tone="ok">Your plan</Badge> : null}
      </header>
      <p className="mt-3 flex items-baseline gap-1">
        <span className="text-3xl font-semibold tabular-nums text-ink">{moneyText(plan.charge, plan.currency)}</span>
        <span className="text-sm text-ink-muted">per completed check</span>
      </p>
      <p className="mt-1 text-sm text-ink-muted">
        <span className="font-medium text-ink">{moneyText(plan.minimum_monthly, plan.currency)}</span> monthly minimum
      </p>
      <ul className="mt-4 flex-1 space-y-2 border-t border-border pt-4 text-sm break-words">
        <li className="flex items-start gap-2">
          <Check aria-hidden className="mt-0.5 size-4 shrink-0 text-ok-fg" />
          <span className="text-ink-muted">
            100 checks a month: <span className="font-medium text-ink">{moneyText(small.total, plan.currency)}</span>
            {small.minimumApplied ? " (the minimum)" : ""}
          </span>
        </li>
        <li className="flex items-start gap-2">
          <Check aria-hidden className="mt-0.5 size-4 shrink-0 text-ok-fg" />
          <span className="text-ink-muted">
            1,000 checks a month: <span className="font-medium text-ink">{moneyText(big.total, plan.currency)}</span>
          </span>
        </li>
        <li className="flex items-start gap-2">
          <Check aria-hidden className="mt-0.5 size-4 shrink-0 text-ok-fg" />
          <span className="text-ink-muted">Above {breakEvenChecks(plan)} checks a month you pay by the check.</span>
        </li>
      </ul>
      <div className="mt-5">
        {notice === null ? (
          <Button className="w-full" variant="primary" icon={<CreditCard aria-hidden className="size-4" />} onPress={onBuy}>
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
  const offer = useCellQuery(KEY, (api) => api.verifyApi.plan());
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
        {(d) => (
          <>
            {d.active ? (
              <Hero
                title={`You are on ${d.active.name}: ${moneyText(d.active.charge, d.active.currency)} per completed check, ${moneyText(d.active.minimum_monthly, d.active.currency)} monthly minimum.`}
                text="A later price change does not alter what you agreed. A plan changes only after Stripe confirms your payment."
                tiles={[
                  { value: moneyText(d.active.charge, d.active.currency), label: "Per completed check", tone: "info" },
                  { value: moneyText(d.active.minimum_monthly, d.active.currency), label: "Monthly minimum", tone: "ok" },
                ]}
              />
            ) : null}
            <ol className="grid gap-3 md:grid-cols-3" aria-label="How a plan changes">
              {[["1 · Choose a plan", "Pick Business or Advanced below, or compare costs first."], ["2 · Stripe confirms your payment", "You pay the monthly minimum now. Checks above the minimum are settled monthly."], ["3 · Your plan changes", "A plan changes only after Stripe confirms your payment."]].map(([t, x]) => (
                <li key={t} className="rounded-2xl border border-border bg-surface p-4 shadow-sm">
                  <p className="font-medium text-ink">{t}</p>
                  <p className="mt-1 text-sm text-ink-muted">{x}</p>
                </li>
              ))}
            </ol>
            <Compare plans={d.plans} />
            <Card className="rounded-2xl border-t-4 border-t-brand-500 shadow-sm" title="Your identity verification plan" description={d.note}>
              {d.active ? (
                <p className="text-sm text-ink">
                  <span className="font-medium">{d.active.name}</span>: {moneyText(d.active.charge, d.active.currency)} per completed check, {moneyText(d.active.minimum_monthly, d.active.currency)} monthly minimum
                  {d.active.activated_at ? (
                    <>
                      , on since <DateTime value={d.active.activated_at} />
                    </>
                  ) : null}
                  . A later price change does not alter what you agreed.
                </p>
              ) : (
                <p className="text-sm text-ink-muted">You have not chosen a plan yet. Pick one below and pay its monthly minimum to start.</p>
              )}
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
            </Card>
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4 [&>article]:min-w-0">
              {d.plans.map((p) => {
                const state = planState(p, d.active);
                const notice = buyNotice(state, d.purchase_enabled, mayPay);
                return <PlanCard key={p.tier} plan={p} state={state} notice={notice} onBuy={() => setChoosing(p)} />;
              })}
              <article aria-label="Enterprise plan" className="flex flex-col rounded-2xl border border-border bg-surface p-5 shadow-sm">
                <h3 className="text-lg font-semibold text-ink">{d.enterprise.name}</h3>
                <p className="mt-3 text-base font-medium text-ink-muted">Priced by agreement</p>
                <p className="mt-4 flex-1 rounded-lg bg-sunken p-3 text-sm text-ink-muted">For high volumes or special terms. It is arranged with our team and has no price on this page.</p>
              </article>
            </div>
            {d.settlements.length ? (
              <Card className="rounded-2xl shadow-sm" title="Monthly settlements" description="What each ended month came to beyond the minimum you paid up front, and how it was charged.">
                <ul className="space-y-1.5 text-sm">
                  {d.settlements.map((s) => (
                    <li key={s.settlement_id} className="flex flex-wrap items-baseline gap-x-4">
                      <span className="font-medium text-ink">{s.month}</span>
                      <span className="text-ink-muted">{s.checks} completed checks</span>
                      <span className="tabular-nums text-ink-muted">charged {moneyText(s.amount_due, s.currency)}</span>
                      <Badge tone={s.status === "PAID" ? "ok" : s.status === "NOTHING_DUE" ? "info" : "danger"} size="xs">
                        {s.status === "PAID" ? "Charged" : s.status === "NOTHING_DUE" ? "Nothing to charge" : "Charge failed, we will try again"}
                      </Badge>
                    </li>
                  ))}
                </ul>
              </Card>
            ) : null}
            {choosing ? <BuyDialog plan={choosing} needsDetails={d.needs_billing_details} billingName={d.billing_name} onClose={() => setChoosing(null)} /> : null}
          </>
        )}
      </QueryView>
    </div>
  );
}
