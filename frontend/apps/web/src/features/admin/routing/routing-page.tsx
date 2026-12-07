"use client";

import { PageHeader } from "@zoiko/ui";
import { AlertTriangle, ArrowRightCircle } from "lucide-react";
import { useState } from "react";
import { Tab, TabList, TabPanel, Tabs as AriaTabs } from "react-aria-components";

import { EntitlementsSection } from "./entitlements-section";
import { ClaimsCostSection, CoverageSection, ProvidersSection, ReleasesSection, SimulationSection, TraceSection } from "./routing-sections";

type RoutingTabId = "coverage" | "providers" | "simulation" | "trace" | "releases" | "claims" | "entitlements";

export function RoutingPage() {
  const [tab, setTab] = useState<RoutingTabId>("coverage");

  const tabs: { id: RoutingTabId; label: string; content: React.ReactNode }[] = [
    { id: "coverage", label: "Coverage", content: <CoverageSection onInspect={() => setTab("providers")} /> },
    { id: "providers", label: "Providers & data paths", content: <ProvidersSection /> },
    { id: "simulation", label: "Simulation", content: <SimulationSection /> },
    { id: "trace", label: "Trace & recovery", content: <TraceSection /> },
    { id: "releases", label: "Releases", content: <ReleasesSection /> },
    { id: "claims", label: "Claims & cost", content: <ClaimsCostSection /> },
    { id: "entitlements", label: "Provider entitlements", content: <EntitlementsSection /> },
  ];

  return (
    <div className="zid-routing-theme space-y-5">
      <RoutingHeroHeader />

      <div
        role="note"
        className="flex items-start gap-3.5 rounded-2xl border border-[#F5C582] bg-[#FEF3C7]/85 px-5 py-4 text-sm dark:border-amber-700/60 dark:bg-amber-950/40 sm:items-center"
      >
        <AlertTriangle aria-hidden="true" className="mt-0.5 size-6 shrink-0 text-[#B45309] dark:text-amber-400 sm:mt-0" />
        <p className="leading-relaxed text-[#78350F] dark:text-amber-100">
          <span className="me-2 font-extrabold tracking-tight text-[#B45309] dark:text-amber-300">SAFETY FLOOR</span>
          No route may weaken an assurance floor, bypass data restrictions, or activate an unqualified provider. Only approved, current evidence counts; a chosen provider is never a verified identity.
        </p>
      </div>

      <AriaTabs selectedKey={tab} onSelectionChange={(k) => setTab(String(k) as RoutingTabId)}>
        <TabList
          aria-label="Coverage and routing"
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

function RoutingHeroHeader() {
  return (
    <PageHeader
      icon={ArrowRightCircle}
      title="Coverage & Routing"
      description="Discover eligible coverage. Configure safe routes. Prove operational readiness."
    />
  );
}
