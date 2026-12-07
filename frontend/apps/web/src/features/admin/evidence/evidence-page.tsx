"use client";

import type { PlatformAlert } from "@zoiko/api-client";
import { Button, Card, DateTime, LoadingRows, StatusBadge } from "@zoiko/ui";
import { ShieldCheck } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { Tab, TabList, TabPanel, Tabs as AriaTabs } from "react-aria-components";

import { ApiErrorView, QueryView, useCellMutation, useCellQuery } from "@/lib/cell";

import { PublishSignalSection } from "../signals/publish-signal";
import { SecurityStateSection } from "../signals/security-state";
import { StreamsSection } from "../signals/streams";
import { TrustRoomSection } from "@/features/trust-room/room";

import { AuditSection } from "./audit";
import { BulkExportsSection } from "./bulk-exports";
import { CasesSection } from "./cases";
import { HoldsSection } from "./holds";
import { KeysSection, ResolveHandleSection } from "./keys-identity";
import { ProvenanceSection } from "./provenance";
import { ReceiptsSection } from "./receipts";
import { SecurityPostureSection, type SecurityTabId } from "./security-posture";
import { environmentLabel } from "./wf08-logic";
import {
  AuthorityAtDecisionSection,
  ClaimsRegisterSection,
  ExportRequestsSection,
  ForensicSection,
  StatusListSection,
  TrustInspectorSection,
} from "./wf08-sections";

const VALID_TABS = new Set<SecurityTabId>(["posture", "incidents", "access-reviews", "audit", "evidence", "settings"]);

function parseTab(raw: string | null): SecurityTabId {
  return raw && VALID_TABS.has(raw as SecurityTabId) ? (raw as SecurityTabId) : "posture";
}

function IncidentsTab() {
  const alerts = useCellQuery(["alerts", "incidents"], (api) => api.alerts.list({}));
  const ack = useCellMutation((api, id: string) => api.alerts.acknowledge(id), {
    invalidate: [["alerts"]],
    success: "Alert acknowledged",
  });
  const resolve = useCellMutation((api, id: string) => api.alerts.resolve(id), {
    invalidate: [["alerts"]],
    success: "Alert resolved",
  });

  return (
    <div className="space-y-5">
      <Card title="Active security alerts" description="Platform alerts and incident notices requiring acknowledgement or containment.">
        <QueryView query={alerts} loadingRows={3}>
          {(d) =>
            d.items.length === 0 ? (
              <p className="text-sm text-ink-muted">No open security alerts for this tenant.</p>
            ) : (
              <ul className="divide-y divide-border/80">
                {d.items.map((a: PlatformAlert) => (
                  <li key={a.alert_id} className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-ink">{a.title}</span>
                        <StatusBadge state={a.severity} kind="Severity" />
                        <StatusBadge state={a.state} kind="Alert state" />
                      </div>
                      <p className="mt-0.5 text-xs text-ink-muted">
                        {a.body} · Last seen <DateTime value={a.last_seen_at} />
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      {a.state === "OPEN" ? (
                        <Button size="sm" variant="secondary" pending={ack.isPending} onPress={() => ack.mutate(a.alert_id)}>
                          Acknowledge
                        </Button>
                      ) : null}
                      {a.state !== "RESOLVED" ? (
                        <Button size="sm" pending={resolve.isPending} onPress={() => resolve.mutate(a.alert_id)}>
                          Resolve
                        </Button>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ul>
            )
          }
        </QueryView>
        {ack.error ? <ApiErrorView error={ack.error} /> : null}
        {resolve.error ? <ApiErrorView error={resolve.error} /> : null}
      </Card>
      <SecurityStateSection />
      <PublishSignalSection />
      <CasesSection />
    </div>
  );
}

function AccessReviewsTab() {
  const tasks = useCellQuery(["alerts", "access-reviews"], (api) => api.alerts.list({ tasksOnly: true }));
  return (
    <div className="space-y-5">
      <Card
        title="Pending access & compliance reviews"
        description="Mandatory operational review tasks, governance approvals, and compliance cases for this organization."
        actions={
          <div className="flex flex-wrap gap-2">
            <Link
              href="/organizations/current/approvals"
              className="inline-flex min-h-9 items-center rounded-lg border border-border bg-surface px-3 py-1.5 text-xs font-semibold text-ink hover:bg-hover"
            >
              Open approvals inbox
            </Link>
            <Link
              href="/admin/compliance"
              className="inline-flex min-h-9 items-center rounded-lg border border-border bg-surface px-3 py-1.5 text-xs font-semibold text-ink hover:bg-hover"
            >
              Compliance console
            </Link>
          </div>
        }
      >
        <QueryView query={tasks} loadingRows={3}>
          {(d) =>
            d.items.length === 0 ? (
              <p className="text-sm text-ink-muted">No overdue review tasks right now.</p>
            ) : (
              <ul className="divide-y divide-border/80 text-sm">
                {d.items.map((t) => (
                  <li key={t.alert_id} className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
                    <div>
                      <p className="font-semibold text-ink">{t.title}</p>
                      <p className="text-xs text-ink-muted">{t.recommended_action || t.body}</p>
                    </div>
                    {t.href ? (
                      <Link
                        href={t.href}
                        className="inline-flex min-h-9 items-center rounded-lg border border-border bg-surface px-3 py-1.5 text-xs font-semibold text-ink hover:bg-hover"
                      >
                        Open
                      </Link>
                    ) : null}
                  </li>
                ))}
              </ul>
            )
          }
        </QueryView>
      </Card>
      <AuthorityAtDecisionSection />
    </div>
  );
}

function EvidencePageInner() {
  const searchParams = useSearchParams();
  const tabParam = searchParams.get("tab");
  const [selectedTab, setSelectedTab] = useState<SecurityTabId>(() => parseTab(tabParam));
  const [prevTabParam, setPrevTabParam] = useState<string | null>(tabParam);
  if (tabParam !== prevTabParam) {
    setPrevTabParam(tabParam);
    if (tabParam && VALID_TABS.has(tabParam as SecurityTabId)) {
      setSelectedTab(tabParam as SecurityTabId);
    }
  }

  const postureQuery = useCellQuery(["security", "posture"], (api) => api.signals.posture());
  const tenantQuery = useCellQuery(["tenant", "me"], (api) => api.tenant.me());

  const envLabel = environmentLabel(postureQuery.data?.environment, tenantQuery.data?.deployment_mode);
  const regionLabel = tenantQuery.data?.home_cell_id ?? "local";

  const tabs: { id: SecurityTabId; label: string; content: React.ReactNode }[] = [
    {
      id: "posture",
      label: "Posture",
      content: (
        <SecurityPostureSection
          posture={postureQuery.data}
          posturePending={postureQuery.isPending}
          postureError={postureQuery.isError ? postureQuery.error : null}
          regionLabel={regionLabel}
          onGoTab={setSelectedTab}
        />
      ),
    },
    { id: "incidents", label: "Incidents", content: <IncidentsTab /> },
    { id: "access-reviews", label: "Access reviews", content: <AccessReviewsTab /> },
    {
      id: "audit",
      label: "Audit",
      content: (
        <div className="space-y-5">
          <AuditSection />
          <ForensicSection />
          <ProvenanceSection />
        </div>
      ),
    },
    {
      id: "evidence",
      label: "Evidence",
      content: (
        <div className="space-y-5">
          <TrustRoomSection />
          <ReceiptsSection />
          <BulkExportsSection />
          <ExportRequestsSection />
          <HoldsSection />
          <StatusListSection />
          <TrustInspectorSection />
          <ClaimsRegisterSection />
        </div>
      ),
    },
    {
      id: "settings",
      label: "Settings",
      content: (
        <div className="space-y-5">
          <StreamsSection />
          <KeysSection />
          <ResolveHandleSection />
        </div>
      ),
    },
  ];

  return (
    <div className="zid-security-theme space-y-5">
      <SecurityAuditHeroHeader />

      <div className="flex flex-wrap items-center gap-2">
        <span className="inline-flex items-center rounded-full bg-[#EFF6FF] px-3.5 py-1 text-xs font-bold text-[#1D4ED8] dark:bg-brand-50 dark:text-brand-500">
          Environment: {envLabel}
        </span>
        <span className="inline-flex items-center rounded-full bg-[#EFF6FF] px-3.5 py-1 text-xs font-bold text-[#1D4ED8] dark:bg-brand-50 dark:text-brand-500">
          Region: {regionLabel}
        </span>
        <span className="inline-flex items-center rounded-full bg-[#F1F5F9] px-3.5 py-1 text-xs font-bold text-ink-muted dark:bg-sunken">
          {postureQuery.data?.as_of ? (
            <>
              {postureQuery.data.synthetic ? "Synthetic data" : "Live data"} · as of <DateTime value={postureQuery.data.as_of} />
            </>
          ) : (
            "Tenant-scoped telemetry"
          )}
        </span>
      </div>

      <AriaTabs selectedKey={selectedTab} onSelectionChange={(k) => setSelectedTab(String(k) as SecurityTabId)}>
        <TabList
          aria-label="Security and Audit"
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

export function EvidencePage() {
  return (
    <Suspense fallback={<LoadingRows rows={4} />}>
      <EvidencePageInner />
    </Suspense>
  );
}

function SecurityAuditHeroHeader() {
  return (
    <header className="relative overflow-hidden rounded-2xl border border-border/80 bg-surface px-6 py-6 shadow-[0_1px_3px_rgba(15,23,42,0.04)] sm:px-8">
      <svg
        aria-hidden="true"
        viewBox="0 0 560 160"
        preserveAspectRatio="none"
        className="pointer-events-none absolute inset-y-0 end-0 h-full w-72 sm:w-[26rem] lg:w-[32rem]"
      >
        <defs>
          <linearGradient id="zid-security-ribbon-a" x1="0%" y1="100%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#38BDF8" stopOpacity="0" />
            <stop offset="55%" stopColor="#38BDF8" stopOpacity="0.16" />
            <stop offset="100%" stopColor="#2563EB" stopOpacity="0.45" />
          </linearGradient>
          <linearGradient id="zid-security-ribbon-b" x1="10%" y1="100%" x2="100%" y2="10%">
            <stop offset="0%" stopColor="#22D3EE" stopOpacity="0" />
            <stop offset="60%" stopColor="#06B6D4" stopOpacity="0.22" />
            <stop offset="100%" stopColor="#3B82F6" stopOpacity="0.55" />
          </linearGradient>
        </defs>
        <path d="M40 160 C 170 155, 340 120, 560 12 L 560 160 Z" fill="url(#zid-security-ribbon-a)" />
        <path d="M120 160 C 260 142, 405 104, 560 28 L 560 66 C 415 124, 285 152, 165 160 Z" fill="url(#zid-security-ribbon-b)" />
        <path d="M90 158 C 235 148, 395 106, 560 18" fill="none" stroke="#60A5FA" strokeOpacity="0.35" strokeWidth="1.5" />
      </svg>
      <div className="relative z-10 flex items-center gap-4 sm:gap-5">
        <span className="flex size-14 shrink-0 items-center justify-center rounded-2xl border border-[#DBEAFE] bg-white text-[#2563EB] shadow-[0_2px_8px_rgba(37,99,235,0.10)] dark:border-brand-200/40 dark:bg-raised dark:text-brand-500">
          <ShieldCheck aria-hidden="true" className="size-7" />
        </span>
        <div className="min-w-0">
          <h1 className="font-serif text-[28px] font-bold leading-tight tracking-tight text-ink sm:text-[34px]">
            Security &amp; Audit
          </h1>
          <p className="mt-1 text-sm leading-relaxed text-ink-muted">
            Observe trust. Contain threats. Prove accountability.
          </p>
        </div>
      </div>
    </header>
  );
}
