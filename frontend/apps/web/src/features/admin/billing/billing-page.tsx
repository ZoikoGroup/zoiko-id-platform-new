"use client";

import type { BillingState } from "@zoiko/api-client";
import { Banner, PageHeader } from "@zoiko/ui";
import { Receipt, Wallet } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { Tab, TabList, TabPanel, Tabs as AriaTabs } from "react-aria-components";

import { QueryView, useCellQuery } from "@/lib/cell";

import { AccessSection, ACCESS_KEY } from "./access";
import { BudgetsSection } from "./budgets";
import { CommitmentsSection } from "./commitments";
import { InvoicesSection } from "./invoices";
import { OverviewSection } from "./overview";
import { PaymentSection } from "./payment";
import { PlanFeaturesSection } from "./plan-features-section";
import { PreviewSection } from "./preview";
import { ProfileSection } from "./profile";
import { SolutionBuilderSection } from "./solution-builder-section";
import { BILLING_KEY, STATE_COPY } from "./shared";
import { PlansSection, SubscriptionSection } from "./subscription";
import { ActivationBanner } from "./activation-banner";
import { UsageSection } from "./usage";

export function BillingPage() {
  // Stripe sends the buyer back with ?payment=saved|cancelled: open the Payment tab so the return is handled there.
  const returning = useSearchParams().get("payment") !== null;
  // The menu follows the person's effective billing permissions (ZID-COM-CL-002); the server still decides every call.
  const access = useCellQuery(ACCESS_KEY, (api) => api.billing.access());
  const can = (key: string) => !access.data?.enforced || access.data.permissions.includes(key);
  // The overview offers one next action; its target is a tab id, so the tabs are controlled here.
  const [tab, setTab] = useState<string | undefined>(returning ? "payment" : undefined);
  const tabs = [
    can("billing.overview.read") ? { id: "overview", label: "Overview", content: <OverviewSection goto={setTab} /> } : null,
    can("billing.overview.read") ? { id: "subscription", label: "Subscription", content: <SubscriptionSection goto={setTab} /> } : null,
    can("billing.overview.read") ? { id: "plans", label: "Plans", content: <PlansSection /> } : null,
    { id: "features", label: "Plan features", content: <PlanFeaturesSection /> },
    { id: "configure", label: "Configure a solution", content: <SolutionBuilderSection /> },
    { id: "usage", label: "Usage", content: <UsageSection /> },
    can("billing.overview.read") ? { id: "preview", label: "Bill preview", content: <PreviewSection /> } : null,
    can("billing.invoice.read") ? { id: "invoices", label: "Invoices", content: <InvoicesSection /> } : null,
    can("billing.overview.read")
      ? {
          id: "commitments",
          label: "Commitments",
          content: <CommitmentsSection canRequest={can("billing.subscription.request_change")} canDelegate={can("billing.access.delegate")} canSeeDelegates={can("billing.audit.read")} />,
        }
      : null,
    can("billing.overview.read") ? { id: "profile", label: "Billing profile", content: <ProfileSection canEdit={can("billing.profile.manage")} canSeeHistory={can("billing.audit.read")} /> } : null,
    can("billing.payment_method.read_masked") ? { id: "payment", label: "Payment", content: <PaymentSection /> } : null,
    { id: "budgets", label: "Budgets", content: <BudgetsSection /> },
    { id: "access", label: "Billing access", content: <AccessSection /> },
  ].filter((t): t is NonNullable<typeof t> => t !== null);

  return (
    <div className="zid-billing-theme">
      <BillingHeroHeader />
      <div className="mb-5 space-y-3 empty:hidden">
        {can("billing.overview.read") ? <StateBanner /> : null}
        {can("billing.overview.read") ? <ActivationBanner /> : null}
      </div>
      <AriaTabs
        selectedKey={tab ?? (can("billing.overview.read") ? "overview" : "features")}
        onSelectionChange={(k) => setTab(String(k))}
      >
        <TabList
          aria-label="Billing"
          className="mb-5 flex flex-nowrap items-center gap-1 overflow-x-auto rounded-xl border border-border/70 bg-[#F1F5F9] p-1.5 dark:bg-sunken"
        >
          {tabs.map((t) => (
            <Tab
              key={t.id}
              id={t.id}
              className="flex shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg px-4 py-2 text-sm font-medium text-ink-muted outline-none transition-all hover:text-ink focus-visible:ring-2 focus-visible:ring-[#2563EB] selected:bg-surface selected:font-semibold selected:text-[#2563EB] selected:shadow-[0_1px_2px_rgba(15,23,42,0.08)] selected:ring-1 selected:ring-border/70 dark:selected:text-brand-500"
            >
              {t.label}
            </Tab>
          ))}
        </TabList>
        {tabs.map((t) => (
          <TabPanel key={t.id} id={t.id} className="outline-none">
            {t.content}
          </TabPanel>
        ))}
      </AriaTabs>
    </div>
  );
}

function BillingHeroHeader() {
  return (
    <PageHeader
      icon={Receipt}
      title="Billing"
      description="Your plan and what it includes, usage against it, the bill so far, invoices and budgets. Figures come from the platform's ledger; this page never decides what you can use."
    />
  );
}

function StateBanner() {
  const state = useCellQuery([...BILLING_KEY, "state"], (api) => api.billing.state());
  return (
    <QueryView query={state} loadingRows={1}>
      {(s) => <StateView s={s} />}
    </QueryView>
  );
}

function StateView({ s }: { s: BillingState }) {
  if (s.state === "ACTIVE" && !s.safety_hold) return null;
  const tone = s.state === "PAST_DUE" ? "warn" : "danger";
  return (
    <Banner tone={tone} icon={Wallet} title={`Billing state: ${s.state.replace("_", " ").toLowerCase()}`} live="polite">
      {s.safety_hold ? "A safety hold is in place on this account. " : ""}
      {STATE_COPY[s.state] ?? ""}
      {s.restricted.length ? (
        <span className="mt-1 block text-xs">Restricted now: {s.restricted.join(", ")}.</span>
      ) : (
        <span className="mt-1 block text-xs">Nothing is restricted right now.</span>
      )}
      {s.never_restricted.length ? <span className="mt-1 block text-xs">Never restricted for billing: {s.never_restricted.join(", ")}.</span> : null}
    </Banner>
  );
}
