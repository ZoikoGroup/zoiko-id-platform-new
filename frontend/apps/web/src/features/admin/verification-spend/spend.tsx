"use client";

import { ApiError } from "@zoiko/api-client";
import type { VerifySettlement } from "@zoiko/api-client";
import { AccessUnavailable, Banner, Button, ButtonLink, Card, DataTable, EmptyState, LoadingRows, Meter, Money, NumberValue, PageHeader, Stat, StatusBadge } from "@zoiko/ui";
import { useState } from "react";

import { ApiErrorView, useCellMutation, useCellQuery } from "@/lib/cell";

import { daysLeftText, minorOf, plainAmount, outcomeText, parseBudget, planMeter, problemText, SPEND_KEY, standing } from "./logic";

function Failed({ error }: { error: unknown }) {
  if (error instanceof ApiError && error.status === 403 && !error.isStepUpRequired && !error.isApprovalRequired) {
    return <EmptyState title="Withheld for your role">Your role does not include this. Nothing was changed.</EmptyState>;
  }
  if (error instanceof ApiError && error.status === 404) return <AccessUnavailable correlationId={error.correlationId} />;
  if (error instanceof ApiError && (error.status === 409 || error.status === 422)) {
    return <Banner tone="danger" title="This could not be done">{problemText(String(error.code ?? ""))}</Banner>;
  }
  return <ApiErrorView error={error} />;
}

function BudgetCard() {
  const budget = useCellQuery([...SPEND_KEY, "budget"], (api) => api.verification.budget());
  const [limit, setLimit] = useState("");
  const [currency, setCurrency] = useState("");
  const set = useCellMutation((api, body: { monthly_limit: string; currency: string }) => api.verification.setBudget(body), {
    invalidate: [SPEND_KEY],
    success: "Monthly limit saved",
  });
  const clear = useCellMutation<void, unknown>((api) => api.verification.clearBudget(), { invalidate: [SPEND_KEY], success: "Monthly limit removed" });
  const parsed = parseBudget(limit, currency);
  const s = standing(budget.data);
  const current = budget.data?.budget;
  return (
    <Card title="Monthly supplier spend limit" description="What the verification suppliers may cost this company each calendar month. At the limit no new verification starts; one already started always finishes.">
      <div className="space-y-3 text-sm">
        {budget.isPending && budget.fetchStatus !== "idle" ? <LoadingRows rows={2} /> : null}
        {budget.isError ? <Failed error={budget.error} /> : null}
        {budget.data ? (
          <Banner tone={s.tone === "neutral" ? "info" : s.tone} title={s.title}>
            {s.text}
            {budget.data.other_currencies?.length ? ` Spend in ${budget.data.other_currencies.join(", ")} is not converted and not counted here.` : ""}
          </Banner>
        ) : null}
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="block font-medium text-ink" htmlFor="vs-limit">Limit per month</label>
            <input id="vs-limit" inputMode="decimal" value={limit} onChange={(e) => setLimit(e.target.value)} placeholder={current?.monthly_limit ?? "2500"} className="w-full rounded-control border border-border bg-surface p-2 text-sm text-ink" />
          </div>
          <div>
            <label className="block font-medium text-ink" htmlFor="vs-currency">Currency (three letters)</label>
            <input id="vs-currency" value={currency} onChange={(e) => setCurrency(e.target.value)} placeholder={current?.currency ?? "GBP"} maxLength={3} className="w-full rounded-control border border-border bg-surface p-2 text-sm uppercase text-ink" />
          </div>
        </div>
        {limit || currency ? !parsed.ok ? <p className="text-danger">{parsed.reason}</p> : null : null}
        <p className="text-ink-muted">There is no default amount. The number is yours to set; zero means none this month.</p>
        <div className="flex flex-wrap gap-2">
          <Button pending={set.isPending} isDisabled={!parsed.ok} onPress={() => parsed.ok && set.mutate({ monthly_limit: parsed.limit, currency: parsed.currency })}>
            Save limit
          </Button>
          {current ? (
            <Button variant="secondary" pending={clear.isPending} onPress={() => clear.mutate()}>
              Remove the limit
            </Button>
          ) : null}
        </div>
        {set.error ? <Failed error={set.error} /> : null}
        {clear.error ? <Failed error={clear.error} /> : null}
      </div>
    </Card>
  );
}

function PlanCard() {
  const q = useCellQuery([...SPEND_KEY, "plan"], (api) => api.verifyApi.planStanding());
  const v = q.data;
  const st = v?.standing;
  const cur = v?.plan?.currency ?? "GBP";
  const meter = planMeter(v);
  const money = (amount: string) => <Money minor={minorOf(amount)} currency={cur} />;
  return (
    <Card
      title="Your verification plan, this month"
      description="What you have spent on completed identity checks this calendar month, the credit your plan's monthly minimum gives you, and what is still left. Counts and amounts only: no person, no claim, no evidence."
    >
      <div className="space-y-4 text-sm">
        {q.isPending && q.fetchStatus !== "idle" ? <LoadingRows rows={3} /> : null}
        {q.isError ? <Failed error={q.error} /> : null}
        {v?.unlimited ? (
          <Banner tone="ok" title="Unlimited identity verification">
            Zoiko has given your company unlimited identity verification. Checks are counted but not charged. {v.checks_used} completed this month.
          </Banner>
        ) : null}
        {v && !v.plan && !v.unlimited ? (
          <EmptyState
            title="You are not on a verification plan yet"
            action={<ButtonLink href="/verify-api" variant="primary">Choose a plan</ButtonLink>}
          >
            {v.checks_used > 0 ? `${v.checks_used} checks have completed this month. ` : ""}A plan gives you a monthly credit of checks at a fixed price per check. Until you choose one there is no credit to show.
          </EmptyState>
        ) : null}
        {v?.plan && st && meter && !v.unlimited ? (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge state={v.plan.status} />
              <span className="font-medium text-ink">{v.plan.name} plan</span>
              <span className="text-ink-muted">
                · {money(v.plan.charge)} per check · {money(v.plan.minimum_monthly)} a month, paid up front
              </span>
            </div>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <Stat label="Spent this month" value={money(st.spent)} hint={`${st.checks_used} completed checks at ${plainAmount(v.plan.charge)} ${cur} each`} />
              <Stat label="Credit left" value={money(st.credit_remaining)} hint={`of ${st.credit_total} ${cur} paid up front`} />
              <Stat label="Checks left in your credit" value={st.checks_remaining === null ? "Not limited" : <NumberValue value={st.checks_remaining} />} hint={st.checks_included === null ? undefined : `of ${st.checks_included} the credit covers`} />
              <Stat label="Beyond your credit" value={money(st.amount_beyond_credit)} hint={st.checks_beyond_credit ? `${st.checks_beyond_credit} checks, settled after the month ends` : "Nothing to settle so far"} />
            </div>
            <Meter
              label="Credit used"
              value={meter.pct}
              tone={meter.tone}
              valueText={`${st.credit_used} of ${st.credit_total} ${cur} (${meter.pct}%)`}
            />
            <Banner tone={meter.tone === "warn" ? "warn" : "info"} title={meter.title}>
              {meter.text} This month runs {v.period_start} to {v.period_end}, {daysLeftText(v.days_left)}.
            </Banner>
            <p className="text-ink-muted">{v.note}</p>
            <div className="flex flex-wrap gap-2">
              <ButtonLink href="/verify-api">Change plan or see prices</ButtonLink>
            </div>
            <DataTable<VerifySettlement>
              caption="Earlier months"
              rows={v.settlements}
              rowKey={(r) => r.settlement_id}
              empty="No month has been settled yet."
              columns={[
                { key: "month", header: "Month", pinned: true, render: (r) => r.month },
                { key: "plan", header: "Plan", render: (r) => r.name },
                { key: "checks", header: "Checks", render: (r) => <NumberValue value={r.checks} /> },
                { key: "usage", header: "Usage", render: (r) => <Money minor={minorOf(r.usage_amount)} currency={r.currency} /> },
                { key: "prepaid", header: "Paid up front", render: (r) => <Money minor={minorOf(r.prepaid)} currency={r.currency} /> },
                { key: "due", header: "Settled after", render: (r) => <Money minor={minorOf(r.amount_due)} currency={r.currency} /> },
                { key: "tax", header: "Tax on it", render: (r) => <Money minor={minorOf(r.tax_amount)} currency={r.currency} /> },
                { key: "status", header: "Status", render: (r) => <StatusBadge state={r.status} /> },
              ]}
            />
          </>
        ) : null}
      </div>
    </Card>
  );
}

type Row = { adapter_id: string; status: string; outcome: string | null; sessions: number };

function UsageCard() {
  const usage = useCellQuery([...SPEND_KEY, "usage"], (api) => api.verification.usage());
  const u = usage.data;
  return (
    <Card title="Verification activity, last 30 days" description="Counts only, for Finance and operations: no person, no claim, no evidence. What each attempt cost is in the vendor cost report.">
      <div className="space-y-3 text-sm">
        {usage.isPending && usage.fetchStatus !== "idle" ? <LoadingRows rows={3} /> : null}
        {usage.isError ? <Failed error={usage.error} /> : null}
        {u ? (
          <>
            <p>
              <strong>{u.total_sessions}</strong> verifications, <strong>{u.repeat_attempts}</strong> repeat attempts by the same person, <strong>{u.failover_sessions}</strong> moved to another supplier ({u.failover_verified} of them verified).
            </p>
            <p className="text-ink-muted">
              Review cases: {Object.keys(u.review_cases).length ? Object.entries(u.review_cases).map(([k, n]) => `${n} ${k.toLowerCase().replaceAll("_", " ")}`).join(", ") : "none"}.
            </p>
            <DataTable<Row>
              caption="By supplier and outcome"
              rows={u.sessions}
              rowKey={(r) => `${r.adapter_id}|${r.status}|${r.outcome ?? ""}`}
              empty="No verifications in this period."
              columns={[
                { key: "adapter", header: "Supplier", pinned: true, render: (r) => r.adapter_id },
                { key: "outcome", header: "Outcome", render: (r) => outcomeText(r.status, r.outcome) },
                { key: "n", header: "Verifications", render: (r) => r.sessions },
              ]}
            />
          </>
        ) : null}
      </div>
    </Card>
  );
}

export function VerificationSpendPage() {
  return (
    <>
      <PageHeader
        title="Verification spend"
        description="See what your identity-verification plan has cost this month and what credit and checks are left, then set how much verification suppliers may cost. The platform enforces the limit; it never picks the number for you."
        breadcrumbs={[{ label: "Verification spend" }]}
      />
      <div className="space-y-4">
        <PlanCard />
        <BudgetCard />
        <UsageCard />
      </div>
    </>
  );
}
