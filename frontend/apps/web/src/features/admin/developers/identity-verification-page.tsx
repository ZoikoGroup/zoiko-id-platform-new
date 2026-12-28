"use client";

import { PageHeader, Tabs } from "@zoiko/ui";
import { CreditCard, Lock } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useState } from "react";

import { useCellQuery } from "@/lib/cell";

import { ConnectGuideSection } from "./connect-guide";
import { DeliveriesSection } from "./deliveries";
import { CertificationSection, TryItSection } from "./diagnostics";
import { MoreSection } from "./developers-page";
import { EndpointsSection } from "./endpoints";
import { OverviewSection } from "./overview";
import { ResultAddress } from "./result-address";
import { ResultsHero } from "./results";
import { VerifyApiSection } from "./verify-api";
import { PlanHero, planChips, usePlanOffer, VerifyPlanSection } from "./verify-plan";

/** The one place for the identity verification product: everything a company needs to add it to another project, in the order it needs it. The Developers page keeps the same parts for people who prefer
 * the engineering view. */
export function IdentityVerificationPage() {
  const wanted = useSearchParams().get("tab");
  const [tab, setTab] = useState(wanted && ["home", "verify-api", "connect", "endpoints", "results", "plan", "try", "more"].includes(wanted) ? wanted : "home");
  const [appId, setAppId] = useState("");
  const apps = useCellQuery(["developers", "applications"], (api) => api.verifyApi.applications());
  const list = apps.data?.items ?? [];
  const app = list.find((a) => a.application_id === appId) ?? list[0];
  const plan = usePlanOffer(tab === "plan");
  const onPlan = tab === "plan" && plan.data;
  const onResults = tab === "results";
  const chip = "inline-flex min-h-8 items-center gap-1.5 rounded-full border border-border bg-surface/80 px-3 text-sm font-medium text-ink";
  return (
    <>
      <PageHeader
        title={onPlan ? "Plan & payment" : onResults ? "Verifications & usage" : "Verify Dashboard"}
        description={
          onPlan
            ? plan.data!.note
            : onResults
              ? "Search the verifications your applications started, open one to see how it was decided, and check your usage."
              : "Verify your own customers from your own project. The Overview shows how many checks ran and how they ended; the other tabs hold the keys, the connection guide, the webhooks and every verification."
        }
        meta={
          onPlan ? (
            <>
              {planChips(plan.data!).map((c) => (
                <span key={c.text} className={chip}>
                  {c.icon === "lock" ? <Lock aria-hidden className="size-3.5 text-ink-muted" /> : <CreditCard aria-hidden className="size-3.5 text-ink-muted" />}
                  {c.text}
                </span>
              ))}
            </>
          ) : app ? (
            <span className="inline-flex min-h-8 items-center rounded-full border border-brand-200 bg-brand-50 px-3 text-sm font-medium text-brand-700">
              Application: {app.name} ({app.environment.toLowerCase()})
            </span>
          ) : null
        }
      />
      {onPlan ? (
        <div className="mb-4">
          <PlanHero offer={plan.data!} />
        </div>
      ) : null}
      {onResults ? (
        <div className="mb-4">
          <ResultsHero />
        </div>
      ) : null}
      <Tabs
        label="Identity verification"
        selectedTab={tab}
        onSelectionChange={setTab}
        tabs={[
          {
            id: "home",
            label: "Overview",
            content: <OverviewSection onGo={setTab} appId={app?.application_id ?? ""} onAppChange={setAppId} />,
          },
          { id: "verify-api", label: "Applications and keys", content: <VerifyApiSection show="applications" /> },
          { id: "connect", label: "Connect your project", content: <ConnectGuideSection /> },
          {
            id: "endpoints",
            label: "Webhooks",
            content: (
              <div className="space-y-6">
                <ResultAddress appId={app?.application_id ?? ""} apps={list} onAppChange={setAppId} />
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
          { id: "results", label: "Verifications and usage", content: <VerifyApiSection show="activity" /> },
          { id: "plan", label: "Plan and payment", content: <VerifyPlanSection /> },
          {
            id: "try",
            label: "Test",
            content: (
              <div className="space-y-6">
                <TryItSection />
                <CertificationSection />
              </div>
            ),
          },
          { id: "more", label: "More", content: <MoreSection /> },
        ]}
      />
    </>
  );
}
