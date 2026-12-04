"use client";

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
    <header className="relative overflow-hidden rounded-2xl border border-border/80 bg-surface px-5 py-5 shadow-[0_1px_3px_rgba(15,23,42,0.04)] sm:px-8">
      <svg
        aria-hidden="true"
        viewBox="0 0 560 160"
        preserveAspectRatio="none"
        className="pointer-events-none absolute inset-y-0 end-0 h-full w-72 sm:w-[26rem] lg:w-[32rem]"
      >
        <defs>
          <linearGradient id="zid-routing-ribbon-a" x1="0%" y1="100%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#38BDF8" stopOpacity="0" />
            <stop offset="55%" stopColor="#38BDF8" stopOpacity="0.16" />
            <stop offset="100%" stopColor="#2563EB" stopOpacity="0.45" />
          </linearGradient>
          <linearGradient id="zid-routing-ribbon-b" x1="10%" y1="100%" x2="100%" y2="10%">
            <stop offset="0%" stopColor="#22D3EE" stopOpacity="0" />
            <stop offset="60%" stopColor="#06B6D4" stopOpacity="0.22" />
            <stop offset="100%" stopColor="#3B82F6" stopOpacity="0.55" />
          </linearGradient>
        </defs>
        <path d="M40 160 C 170 155, 340 120, 560 12 L 560 160 Z" fill="url(#zid-routing-ribbon-a)" />
        <path d="M120 160 C 260 142, 405 104, 560 28 L 560 66 C 415 124, 285 152, 165 160 Z" fill="url(#zid-routing-ribbon-b)" />
        <path d="M90 158 C 235 148, 395 106, 560 18" fill="none" stroke="#60A5FA" strokeOpacity="0.35" strokeWidth="1.5" />
      </svg>
      <div className="relative z-10 flex items-center gap-4 sm:gap-5">
        <span className="flex size-11 shrink-0 items-center justify-center rounded-2xl border border-[#DBEAFE] bg-white text-[#2563EB] shadow-[0_2px_8px_rgba(37,99,235,0.10)] dark:border-brand-200/40 dark:bg-raised dark:text-brand-500">
          <ArrowRightCircle aria-hidden="true" className="size-5" />
        </span>
        <div className="min-w-0">
          <h1 className="font-display text-[1.25rem] font-bold leading-tight tracking-tight text-ink sm:text-[1.5rem]">
            Coverage &amp; Routing
          </h1>
          <p className="mt-1 text-sm leading-relaxed text-ink-muted">
            Discover eligible coverage. Configure safe routes. Prove operational readiness.
          </p>
        </div>
      </div>
    </header>
  );
}
