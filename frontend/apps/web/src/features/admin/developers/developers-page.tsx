"use client";

import { Tabs } from "@zoiko/ui";
import { Code2 } from "lucide-react";
import { useState } from "react";
import { Tab, TabList, TabPanel, Tabs as AriaTabs } from "react-aria-components";

import { useCellQuery } from "@/lib/cell";

import { DeliveriesSection } from "./deliveries";
import { ErrorCatalogSection, SdkRegisterSection } from "./developer-home";
import { DeveloperOverviewSection, type DevelopersTabId } from "./developer-overview";
import {
  CertificationSection,
  ClaimsSection,
  EndpointHealthSection,
  RequestExplorerSection,
  ScopeHistorySection,
  TraceSection,
  TryItSection,
} from "./diagnostics";
import { EndpointsSection } from "./endpoints";
import { GoLive } from "./go-live";
import { RateLimitsSection } from "./rate-limits";
import { SandboxSection } from "./sandbox";
import { UsageSection } from "./usage";
import { VerifyApiSection } from "./verify-api";
import { VerifyGuideSection } from "./verify-guide";

/** Everything a first customer does not need on day one. Kept exported for the Verify API wrapper page. */
export function MoreSection() {
  return (
    <Tabs
      label="More developer tools"
      tabs={[
        { id: "deliveries", label: "Delivery log", content: <DeliveriesSection /> },
        { id: "usage", label: "Usage", content: <UsageSection /> },
        { id: "limits", label: "Rate limits", content: <RateLimitsSection /> },
        { id: "sandbox", label: "Test identities", content: <SandboxSection /> },
        { id: "verify", label: "Verify signatures", content: <VerifyGuideSection /> },
        { id: "scopes", label: "Scopes", content: <ScopeHistorySection /> },
        { id: "health", label: "Endpoint health", content: <EndpointHealthSection /> },
        { id: "requests", label: "Requests", content: <RequestExplorerSection /> },
        { id: "trace", label: "Trace", content: <TraceSection /> },
        { id: "sdks", label: "SDKs", content: <SdkRegisterSection /> },
        { id: "claims", label: "Public claims", content: <ClaimsSection /> },
        { id: "errors", label: "Errors", content: <ErrorCatalogSection /> },
      ]}
    />
  );
}

export function DevelopersPage() {
  const [tab, setTab] = useState<DevelopersTabId>("overview");
  const [selectedAppId, setSelectedAppId] = useState("");

  const appsQuery = useCellQuery(["developers", "applications"], (api) => api.verifyApi.applications());
  const tenantQuery = useCellQuery(["tenant", "me"], (api) => api.tenant.me());

  const apps = appsQuery.data?.items ?? [];
  const chosen = apps.some((a) => a.application_id === selectedAppId) ? selectedAppId : (apps[0]?.application_id ?? "");
  const activeApp = apps.find((a) => a.application_id === chosen);

  const environmentLabel = activeApp ? (activeApp.environment === "PRODUCTION" ? "Production" : "Sandbox") : "Sandbox";
  const regionLabel = tenantQuery.data?.home_cell_id ?? "local";

  const tabs: { id: DevelopersTabId; label: string; content: React.ReactNode }[] = [
    {
      id: "overview",
      label: "Overview",
      content: (
        <DeveloperOverviewSection
          apps={apps}
          chosen={chosen}
          onChoose={setSelectedAppId}
          environmentLabel={environmentLabel}
          regionLabel={regionLabel}
          onGoTab={setTab}
        />
      ),
    },
    {
      id: "api-sdks",
      label: "API & SDKs",
      content: (
        <div className="space-y-5">
          <VerifyApiSection />
          <SdkRegisterSection />
          <ScopeHistorySection />
          <VerifyGuideSection />
          <ErrorCatalogSection />
        </div>
      ),
    },
    {
      id: "sandbox",
      label: "Sandbox",
      content: (
        <div className="space-y-5">
          <TryItSection />
          <SandboxSection />
        </div>
      ),
    },
    {
      id: "readiness",
      label: "Readiness",
      content: (
        <div className="space-y-5">
          <GoLive onCreateProduction={() => setTab("api-sdks")} />
          <CertificationSection />
          <EndpointsSection />
          <ClaimsSection />
        </div>
      ),
    },
    {
      id: "diagnostics",
      label: "Diagnostics",
      content: (
        <div className="space-y-5">
          <RequestExplorerSection />
          <TraceSection />
          <EndpointHealthSection />
          <DeliveriesSection />
          <UsageSection />
          <RateLimitsSection />
        </div>
      ),
    },
  ];

  return (
    <div className="zid-developers-theme space-y-5">
      <DevelopersHeroHeader />

      <div className="flex flex-wrap items-center gap-2">
        <span className="inline-flex items-center rounded-full bg-[#EFF6FF] px-3.5 py-1 text-xs font-bold text-[#1D4ED8] dark:bg-brand-50 dark:text-brand-500">
          Environment: {environmentLabel}
        </span>
        <span className="inline-flex items-center rounded-full bg-[#EFF6FF] px-3.5 py-1 text-xs font-bold text-[#1D4ED8] dark:bg-brand-50 dark:text-brand-500">
          Region: {regionLabel}
        </span>
        <span className="inline-flex items-center rounded-full bg-[#F1F5F9] px-3.5 py-1 text-xs font-bold text-ink-muted dark:bg-sunken">
          {activeApp ? `Client: ${activeApp.name}` : `${apps.length} applications`}
        </span>
      </div>

      <AriaTabs selectedKey={tab} onSelectionChange={(k) => setTab(String(k) as DevelopersTabId)}>
        <TabList
          aria-label="Developers"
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

function DevelopersHeroHeader() {
  return (
    <header className="relative overflow-hidden rounded-2xl border border-border/80 bg-surface px-6 py-6 shadow-[0_1px_3px_rgba(15,23,42,0.04)] sm:px-8">
      <svg
        aria-hidden="true"
        viewBox="0 0 560 160"
        preserveAspectRatio="none"
        className="pointer-events-none absolute inset-y-0 end-0 h-full w-72 sm:w-[26rem] lg:w-[32rem]"
      >
        <defs>
          <linearGradient id="zid-developers-ribbon-a" x1="0%" y1="100%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#38BDF8" stopOpacity="0" />
            <stop offset="55%" stopColor="#38BDF8" stopOpacity="0.16" />
            <stop offset="100%" stopColor="#2563EB" stopOpacity="0.45" />
          </linearGradient>
          <linearGradient id="zid-developers-ribbon-b" x1="10%" y1="100%" x2="100%" y2="10%">
            <stop offset="0%" stopColor="#22D3EE" stopOpacity="0" />
            <stop offset="60%" stopColor="#06B6D4" stopOpacity="0.22" />
            <stop offset="100%" stopColor="#3B82F6" stopOpacity="0.55" />
          </linearGradient>
        </defs>
        <path d="M40 160 C 170 155, 340 120, 560 12 L 560 160 Z" fill="url(#zid-developers-ribbon-a)" />
        <path d="M120 160 C 260 142, 405 104, 560 28 L 560 66 C 415 124, 285 152, 165 160 Z" fill="url(#zid-developers-ribbon-b)" />
        <path d="M90 158 C 235 148, 395 106, 560 18" fill="none" stroke="#60A5FA" strokeOpacity="0.35" strokeWidth="1.5" />
      </svg>
      <div className="relative z-10 flex items-center gap-4 sm:gap-5">
        <span className="flex size-14 shrink-0 items-center justify-center rounded-2xl border border-[#DBEAFE] bg-white text-[#2563EB] shadow-[0_2px_8px_rgba(37,99,235,0.10)] dark:border-brand-200/40 dark:bg-raised dark:text-brand-500">
          <Code2 aria-hidden="true" className="size-7" />
        </span>
        <div className="min-w-0">
          <h1 className="font-serif text-[28px] font-bold leading-tight tracking-tight text-ink sm:text-[34px]">
            Developers
          </h1>
          <p className="mt-1 text-sm leading-relaxed text-ink-muted">
            Discover. Integrate. Validate. Deploy with authority.
          </p>
        </div>
      </div>
    </header>
  );
}
