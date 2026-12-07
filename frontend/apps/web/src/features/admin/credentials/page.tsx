"use client";

import { AlertTriangle, Archive } from "lucide-react";
import { useState } from "react";
import { Tab, TabList, TabPanel, Tabs as AriaTabs } from "react-aria-components";

import { useCellQuery } from "@/lib/cell";

import { EvidenceSection } from "./evidence";
import { PassSchemasSection } from "./pass-schemas";
import { CredentialInventory } from "./inventory";
import { INVENTORY_KEY, PAGE_SIZE } from "./inventory-logic";
import { PresentationPanel } from "./presentation";
import { SharingStatusSection } from "./sharing-status";

export function CredentialsAdminPage() {
  const [tab, setTab] = useState("credentials");
  // the same cached read the inventory makes: the banner says "sample data is synthetic" only when the cell says so
  const synthetic = useCellQuery(
    [...INVENTORY_KEY, { page: 1, page_size: PAGE_SIZE }],
    (api) => api.credentials.inventory({ page: 1, page_size: PAGE_SIZE }),
  ).data?.synthetic;

  return (
    <div className="zid-credentials-theme space-y-5">
      <CredentialsHeroHeader />

      <div
        role="note"
        className="flex items-start gap-3.5 rounded-2xl border border-[#F5C582] bg-[#FEF3C7]/85 px-6 py-4 text-sm dark:border-amber-700/60 dark:bg-amber-950/40"
      >
        <AlertTriangle aria-hidden="true" className="mt-0.5 size-6 shrink-0 text-[#B45309] dark:text-amber-400" />
        <p className="leading-relaxed text-[#78350F] dark:text-amber-100">
          <span className="me-2 font-extrabold tracking-tight text-[#B45309] dark:text-amber-300">
            VALID IS NOT SUFFICIENT
          </span>
          A cryptographically valid credential is not necessarily current, trusted or sufficient for a purpose. Status changes, configurations, issuer trust and relying-party
          registrations are critical (R3) actions: the cell asks for a fresh passkey check before applying them.
          {synthetic ? " Sample data is synthetic." : ""}
        </p>
      </div>

      <AriaTabs selectedKey={tab} onSelectionChange={(k) => setTab(String(k))}>
        <TabList
          aria-label="Credentials and evidence"
          className="mb-4 inline-flex flex-nowrap items-center gap-1 overflow-x-auto rounded-xl border border-border/70 bg-[#F1F5F9] p-1 dark:bg-sunken"
        >
          {[
            { id: "credentials", label: "Credentials" },
            { id: "evidence", label: "Evidence" },
            { id: "sharing", label: "Sharing & status" },
            { id: "pass", label: "Pass schemas" },
          ].map((t) => (
            <Tab
              key={t.id}
              id={t.id}
              className="flex shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg px-4 py-2 text-sm font-semibold text-ink-muted outline-none transition-all hover:text-ink focus-visible:ring-2 focus-visible:ring-[#2563EB] selected:bg-surface selected:font-bold selected:text-[#2563EB] selected:shadow-[0_1px_4px_rgba(7,20,38,0.12)] dark:selected:text-brand-500"
            >
              {t.label}
            </Tab>
          ))}
        </TabList>

        <TabPanel id="credentials" className="outline-none">
          <AriaTabs defaultSelectedKey="credential">
            <TabList aria-label="Credential views" className="mb-4 flex items-center gap-1 border-b-2 border-border/80">
              <Tab
                id="credential"
                className="-mb-[2px] cursor-pointer whitespace-nowrap border-b-[3px] border-transparent px-4 py-2.5 text-sm font-semibold text-ink-muted outline-none transition-colors hover:text-ink focus-visible:ring-2 focus-visible:ring-[#2563EB] selected:border-[#2563EB] selected:font-bold selected:text-[#2563EB] dark:selected:text-brand-500"
              >
                Credential
              </Tab>
              <Tab
                id="verify"
                className="-mb-[2px] cursor-pointer whitespace-nowrap border-b-[3px] border-transparent px-4 py-2.5 text-sm font-semibold text-ink-muted outline-none transition-colors hover:text-ink focus-visible:ring-2 focus-visible:ring-[#2563EB] selected:border-[#2563EB] selected:font-bold selected:text-[#2563EB] dark:selected:text-brand-500"
              >
                Verify a presentation
              </Tab>
            </TabList>
            <TabPanel id="credential" className="outline-none">
              <CredentialInventory onViewEvidence={() => setTab("evidence")} />
            </TabPanel>
            <TabPanel id="verify" className="outline-none">
              <PresentationPanel />
            </TabPanel>
          </AriaTabs>
        </TabPanel>

        <TabPanel id="evidence" className="outline-none">
          <EvidenceSection />
        </TabPanel>

        <TabPanel id="sharing" className="outline-none">
          <SharingStatusSection />
        </TabPanel>

        <TabPanel id="pass" className="outline-none">
          <PassSchemasSection />
        </TabPanel>
      </AriaTabs>
    </div>
  );
}

function CredentialsHeroHeader() {
  return (
    <header className="relative overflow-hidden rounded-2xl border border-border/80 bg-surface px-6 py-6 shadow-[0_1px_3px_rgba(15,23,42,0.04)] sm:px-8">
      <svg
        aria-hidden="true"
        viewBox="0 0 560 160"
        preserveAspectRatio="none"
        className="pointer-events-none absolute inset-y-0 end-0 h-full w-72 sm:w-[26rem] lg:w-[32rem]"
      >
        <defs>
          <linearGradient id="zid-credentials-ribbon-a" x1="0%" y1="100%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#38BDF8" stopOpacity="0" />
            <stop offset="55%" stopColor="#38BDF8" stopOpacity="0.16" />
            <stop offset="100%" stopColor="#2563EB" stopOpacity="0.45" />
          </linearGradient>
          <linearGradient id="zid-credentials-ribbon-b" x1="10%" y1="100%" x2="100%" y2="10%">
            <stop offset="0%" stopColor="#22D3EE" stopOpacity="0" />
            <stop offset="60%" stopColor="#06B6D4" stopOpacity="0.22" />
            <stop offset="100%" stopColor="#3B82F6" stopOpacity="0.55" />
          </linearGradient>
        </defs>
        <path d="M40 160 C 170 155, 340 120, 560 12 L 560 160 Z" fill="url(#zid-credentials-ribbon-a)" />
        <path d="M120 160 C 260 142, 405 104, 560 28 L 560 66 C 415 124, 285 152, 165 160 Z" fill="url(#zid-credentials-ribbon-b)" />
        <path d="M90 158 C 235 148, 395 106, 560 18" fill="none" stroke="#60A5FA" strokeOpacity="0.35" strokeWidth="1.5" />
      </svg>
      <div className="relative z-10 flex items-center gap-4 sm:gap-5">
        <span className="flex size-14 shrink-0 items-center justify-center rounded-2xl border border-[#DBEAFE] bg-white text-[#2563EB] shadow-[0_2px_8px_rgba(37,99,235,0.10)] dark:border-brand-200/40 dark:bg-raised dark:text-brand-500">
          <Archive aria-hidden="true" className="size-7" />
        </span>
        <div className="min-w-0">
          <h1 className="font-serif text-[28px] font-bold leading-tight tracking-tight text-ink sm:text-[34px]">
            Credentials &amp; Evidence
          </h1>
          <p className="mt-1 text-sm leading-relaxed text-ink-muted">
            Establish provenance. Verify the claim. Protect the evidence. Prove the decision.
          </p>
        </div>
      </div>
    </header>
  );
}
