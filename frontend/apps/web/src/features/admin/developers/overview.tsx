"use client";

import { Badge, Banner, Button, Card, DataTable, EmptyState, Stat, type Column } from "@zoiko/ui";
import type { VerifyApiResultRow } from "@zoiko/api-client";
import { ShieldCheck } from "lucide-react";
import Link from "next/link";

import { QueryView, useCellQuery } from "@/lib/cell";
import { defaultWindow, failureHeadline, windowParams } from "@/features/command-center/logic";

import { Hero } from "@/features/command-center/parts";

import { InsightsSection } from "./insights";
import { attention, isWaiting, percent, successRate } from "./overview-logic";
import { outcomeLabel } from "./results-logic";
import { ENDPOINTS_KEY } from "./shared";
import { sessionState } from "./test-lab-logic";

const when = (iso: string | null | undefined): string => (iso ? new Date(iso).toLocaleString("en-GB") : "-");
const REFRESH_MS = 15000;

/** The first thing a person sees under Identity verification: how many checks ran this month and how they ended, what needs attention, and the latest verifications. Everything here is read from the platform
 * and refreshes by itself. Sandbox tests are counted apart and never mixed into the live numbers. */
export function OverviewSection({ onGo }: { onGo: (tab: string) => void }) {
  const usage = useCellQuery(["verify-api", "overview", "usage"], (api) => api.verifyApi.usage(), { refetchInterval: REFRESH_MS });
  const recent = useCellQuery(["verify-api", "overview", "recent"], (api) => api.verifyApi.results({ limit: 8 }), { refetchInterval: REFRESH_MS });
  const live = useCellQuery(["verify-api", "overview", "go-live"], (api) => api.verifyApi.goLive(), { refetchInterval: REFRESH_MS * 4 });
  const hooks = useCellQuery([...ENDPOINTS_KEY, "overview"], (api) => api.webhooks.endpoints(), { refetchInterval: REFRESH_MS * 2 });

  const columns: Column<VerifyApiResultRow>[] = [
    { key: "r", header: "Your reference", pinned: true, render: (s) => <span className="font-mono text-xs">{s.customer_reference}</span> },
    { key: "c", header: "Country", render: (s) => s.country },
    { key: "m", header: "Where", render: (s) => <Badge tone={s.mode === "sandbox" ? "info" : "warn"}>{s.mode === "sandbox" ? "Test" : "Live"}</Badge> },
    { key: "s", header: "State", render: (s) => <Badge tone={sessionState(s.status).tone}>{sessionState(s.status).label}</Badge> },
    { key: "o", header: "Result", render: (s) => (s.outcome ? <Badge tone={outcomeLabel(s.outcome).tone}>{outcomeLabel(s.outcome).label}</Badge> : <span className="text-xs text-ink-muted">Not decided</span>) },
    { key: "t", header: "Started", render: (s) => when(s.created_at) },
  ];

  return (
    <div className="space-y-4 sm:space-y-6">
      <QueryView query={usage} loadingRows={2}>
        {(u) => {
          const p = u.totals.production;
          const rate = successRate(p);
          const items = recent.data?.items ?? [];
          const waiting = items.filter((s) => s.mode === "production" && isWaiting(s.status)).length;
          const notes = attention({
            productionOpen: live.data?.grant?.status === "ACTIVE",
            activeWebhooks: (hooks.data?.items ?? []).filter((e) => e.status === "ACTIVE").length,
            waiting,
            inconclusive: p.inconclusive,
            verified: p.verified,
          });
          return (
            <>
              <Hero
                title={`${p.sessions_started} verifications started this month${rate === null ? "." : `; ${percent(rate)} of those that ended were verified.`}`}
                text={`${p.verified} verified, ${p.inconclusive} ended without an answer and ${Math.max(0, p.sessions_started - p.verified - p.not_verified - p.inconclusive)} are still open.`}
                tiles={[
                  { value: String(p.verified), label: "Verified", tone: "ok" },
                  { value: String(p.inconclusive), label: "No answer", tone: "warn" },
                  { value: percent(rate), label: "Success rate", tone: "info" },
                ]}
              />
              <div className="grid grid-cols-1 gap-3 min-[480px]:grid-cols-2 lg:grid-cols-5">
                <StatTile tone="brand-500"><Stat label="Started this month" value={p.sessions_started} hint="Live verifications" /></StatTile>
                <StatTile tone="ok-solid"><Stat label="Verified" value={p.verified} hint="Ended verified" /></StatTile>
                <StatTile tone="border-strong"><Stat label="Not verified" value={p.not_verified} hint="Ended refused" /></StatTile>
                <StatTile tone="warn-fg"><Stat label="No answer" value={p.inconclusive} hint="Left or ran out of tries" /></StatTile>
                <StatTile tone="ok-solid"><Stat label="Success rate" value={percent(rate)} hint="Of the verifications that ended" /></StatTile>
              </div>
              {u.totals.sandbox.sessions_started > 0 ? (
                <p className="text-xs text-ink-muted">Not counted above: {u.totals.sandbox.sessions_started} sandbox tests this month.</p>
              ) : null}
              {notes.length ? (
                <div className="space-y-2">
                  {notes.map((n) => (
                    <Banner key={n.text} tone={n.tone === "warn" ? "warn" : n.tone === "ok" ? "ok" : "info"} title={n.text}>
                      {n.go ? (
                        <Button size="xs" variant="secondary" onPress={() => onGo(n.go!.tab)}>
                          {n.go.label}
                        </Button>
                      ) : null}
                    </Banner>
                  ))}
                </div>
              ) : null}
            </>
          );
        }}
      </QueryView>

      <WhyTheyFail />

      <InsightsSection />

      <Card
        className="rounded-2xl shadow-sm"
        title="Latest verifications"
        description="The newest first. This list refreshes by itself."
        actions={
          <Button size="sm" variant="secondary" onPress={() => onGo("results")}>
            See all and open one
          </Button>
        }
        padded={false}
      >
        <QueryView query={recent} loadingRows={3}>
          {(d) => (
            <DataTable<VerifyApiResultRow>
              caption="Latest verifications"
              columns={columns}
              rows={d.items}
              rowKey={(s) => s.session_id}
              empty={
                <EmptyState title="No verifications yet" icon={ShieldCheck} compact>
                  Start one from your project, or run a test in the Test tab.
                </EmptyState>
              }
            />
          )}
        </QueryView>
      </Card>
    </div>
  );
}

/** Colours the top edge of a figure tile without changing the shared Stat. */
function StatTile({ tone, children }: { tone: string; children: React.ReactNode }) {
  return <div className={`rounded-xl border-t-4 [&>div]:rounded-t-none [&>div]:p-4 [&>div]:shadow-sm ${TONES[tone] ?? ""}`}>{children}</div>;
}
const TONES: Record<string, string> = {
  "brand-500": "border-t-brand-500",
  "ok-solid": "border-t-ok-solid",
  "border-strong": "border-t-border-strong",
  "warn-fg": "border-t-warn-fg",
};

/** A one-line answer to "what is going wrong?" for the last seven days, linking to the full view. It needs analytics access, so for someone without it (or when it cannot load) it simply is not shown. */
function WhyTheyFail() {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  const q = useCellQuery(["verify-api", "overview", "failures"], (api) => api.verifyAnalytics.failures(windowParams(defaultWindow(new Date(), tz))), { refetchInterval: REFRESH_MS * 4 });
  if (!q.data) return null;
  const f = q.data;
  const worst = f.refusals.filter((r) => !r.suppressed && r.count).length;
  return (
    <Banner tone={f.sessions.total === null || (f.sessions.unfinished ?? 0) === 0 ? "info" : "warn"} title="Why verifications fail (last 7 days)">
      <p>{failureHeadline(f)}</p>
      <p className="mt-1">
        <Link className="underline" href="/verify-api/command-center/failures">
          {worst ? `See the ${worst} reason${worst === 1 ? "" : "s"} and what to do about them` : "Open the full breakdown"}
        </Link>
      </p>
    </Banner>
  );
}
