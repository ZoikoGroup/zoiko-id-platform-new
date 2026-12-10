"use client";

import { CheckCircle2, Clock3, CreditCard, FlaskConical, KeyRound, LayoutGrid, MoreHorizontal, Plug, Radio, Search, SquareCheckBig, TrendingUp, TriangleAlert, Webhook } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useState } from "react";
import { Tab, TabList, TabPanel, Tabs as AriaTabs } from "react-aria-components";

import { useCellQuery } from "@/lib/cell";

import { ConnectGuideSection } from "./connect-guide";
import { DeliveriesSection } from "./deliveries";
import { DeveloperHomeSection } from "./developer-home";
import { CertificationSection, TryItSection } from "./diagnostics";
import { MoreSection } from "./developers-page";
import { EndpointsSection } from "./endpoints";
import { OverviewSection } from "./overview";
import { monthSummary, percent, stillOpen, successRate } from "./overview-logic";
import { ResultAddress } from "./result-address";
import { DashboardHero, Pill } from "./verify-dashboard-ui";
import { VerifyApiSection } from "./verify-api";
import { VerifyPlanSection } from "./verify-plan";

const REFRESH_MS = 15000;

/** The one place for the identity verification product: everything a company needs to add it to another project, in the order it needs it. The Developers page keeps the same parts for people who prefer
 * the engineering view. */
export function IdentityVerificationPage() {
  const [tab, setTab] = useState("home");
  const tabs: { id: string; label: string; icon: LucideIcon; content: React.ReactNode }[] = [
    {
      id: "home",
      label: "Overview",
      icon: LayoutGrid,
      content: <OverviewSection onGo={setTab} side={<DeveloperHomeSection onGo={setTab} />} />,
    },
    { id: "verify-api", label: "Applications and keys", icon: KeyRound, content: <VerifyApiSection show="applications" /> },
    { id: "connect", label: "Connect your project", icon: Plug, content: <ConnectGuideSection /> },
    {
      id: "endpoints",
      label: "Webhooks",
      icon: Webhook,
      content: (
        <div className="space-y-6">
          <ResultAddress />
          <DeliveriesSection />
          <details className="rounded-lg border border-border p-3">
            <summary className="cursor-pointer text-sm font-medium text-ink">More options: several addresses, pause or retire one</summary>
            <div className="mt-4">
              <EndpointsSection identityOnly />
            </div>
          </details>
        </div>
      ),
    },
    { id: "results", label: "Verifications and usage", icon: Search, content: <VerifyApiSection show="activity" /> },
    { id: "plan", label: "Plan and payment", icon: CreditCard, content: <VerifyPlanSection /> },
    {
      id: "try",
      label: "Test",
      icon: FlaskConical,
      content: (
        <div className="space-y-6">
          <TryItSection />
          <CertificationSection />
        </div>
      ),
    },
    { id: "more", label: "More", icon: MoreHorizontal, content: <MoreSection /> },
  ];
  return (
    <div className="zid-verify-theme space-y-5">
      <DashboardHero
        icon={SquareCheckBig}
        title="Verify Dashboard"
        description="Verify your own customers from your own project. The Overview shows how many checks ran and how they ended; the other tabs hold every verification, your usage and your plan."
      />
      <HeaderChips />
      <MonthSummary />
      <AriaTabs selectedKey={tab} onSelectionChange={(k) => setTab(String(k))}>
        <TabList
          aria-label="Identity verification"
          className="mb-5 flex flex-nowrap items-center gap-1 overflow-x-auto rounded-xl border border-border/70 bg-[#F1F5F9] p-1.5 dark:bg-sunken"
        >
          {tabs.map((t) => (
            <Tab
              key={t.id}
              id={t.id}
              className="flex shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg px-4 py-2 text-sm font-medium text-ink-muted outline-none transition-all hover:text-ink focus-visible:ring-2 focus-visible:ring-[#2563EB] selected:bg-[#2563EB] selected:font-semibold selected:text-white selected:shadow-[0_1px_2px_rgba(15,23,42,0.12)]"
            >
              <t.icon aria-hidden="true" className="size-4" />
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

/** The application this dashboard is about and that the numbers are live verifications. Real names only: nothing is shown until the applications have loaded. */
function HeaderChips() {
  const apps = useCellQuery(["verify-api", "applications"], (api) => api.verifyApi.applications());
  const list = apps.data?.items ?? [];
  const live = list.find((a) => a.environment === "PRODUCTION") ?? list[0];
  return (
    <div className="flex flex-wrap items-center gap-2">
      {live ? <Pill tone="neutral">{`${live.name} (${live.environment.toLowerCase()})`}</Pill> : null}
      {list.length > 1 ? <Pill tone="neutral">{`${list.length} applications`}</Pill> : null}
      <Pill tone="brand" icon={Radio}>
        Live verifications
      </Pill>
    </div>
  );
}

/** The dark box at the top: one sentence for the month and four figures. It reads the same month counts as the Overview, so the two always agree. */
function MonthSummary() {
  const usage = useCellQuery(["verify-api", "overview", "usage"], (api) => api.verifyApi.usage(), { refetchInterval: REFRESH_MS });
  const apps = useCellQuery(["developers", "applications"], (api) => api.verifyApi.applications());
  const first = apps.data?.items[0]?.application_id ?? "";
  const steps = useCellQuery(["developers", "onboarding", first], (api) => api.verifyApi.onboarding(first), { enabled: first !== "" });
  if (!usage.data) return null;
  const p = usage.data.totals.production;
  const left = steps.data ? steps.data.steps.filter((s) => !s.done).length : null;
  const s = monthSummary(p, left);
  const figures: { label: string; value: string | number; icon: LucideIcon; ring: string; tint: string }[] = [
    { label: "Verified", value: p.verified, icon: CheckCircle2, ring: "border-[#22C55E]/70", tint: "text-[#4ADE80]" },
    { label: "No answer", value: p.inconclusive, icon: TriangleAlert, ring: "border-[#F59E0B]/70", tint: "text-[#FBBF24]" },
    { label: "Still open", value: stillOpen(p), icon: Clock3, ring: "border-[#3B82F6]/70", tint: "text-[#60A5FA]" },
    { label: "Success rate", value: percent(successRate(p)), icon: TrendingUp, ring: "border-[#22C55E]/70", tint: "text-[#4ADE80]" },
  ];
  return (
    <section aria-label="This month" className="grid gap-5 rounded-2xl bg-gradient-to-br from-[#0B1B33] via-[#0F2341] to-[#132E55] p-5 text-white shadow-[0_8px_24px_rgba(7,20,38,0.25)] sm:p-6 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)] lg:items-center">
      <div>
        <p className="font-serif text-lg font-bold leading-snug sm:text-xl">{s.title}</p>
        {s.detail ? <p className="mt-2 text-sm text-white/70">{s.detail}</p> : null}
      </div>
      <dl className="grid grid-cols-2 gap-3">
        {figures.map((f) => (
          <div key={f.label} className={`flex flex-col-reverse rounded-xl border bg-white/5 px-4 py-3 ${f.ring}`}>
            <dt className={`mt-0.5 flex items-center gap-1.5 text-xs ${f.tint}`}>
              <f.icon aria-hidden="true" className="size-3.5" />
              <span className="text-white/80">{f.label}</span>
            </dt>
            <dd className="tabular font-serif text-2xl font-bold">{f.value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
