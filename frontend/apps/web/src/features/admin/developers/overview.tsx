"use client";

import { Button, Card, DataTable, EmptyState, type Column } from "@zoiko/ui";
import type { VerifyApiResultRow, VerifyApiUsage } from "@zoiko/api-client";
import { Check, Info, Search, ShieldCheck, TriangleAlert, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { QueryView, useCellQuery } from "@/lib/cell";
import { defaultWindow, failureHeadline, windowParams } from "@/features/command-center/logic";
import { Pill, TONE_ICON } from "@/features/command-center/parts";

import { DeveloperHomeSection } from "./developer-home";
import { InsightsSection } from "./insights";
import { attention, isWaiting, percent, successRate, type Note } from "./overview-logic";
import { outcomeLabel } from "./results-logic";
import { ResultDialog } from "./results";
import { ENDPOINTS_KEY } from "./shared";
import { sessionState } from "./test-lab-logic";

const when = (iso: string | null | undefined): string => (iso ? new Date(iso).toLocaleString("en-GB") : "-");
const REFRESH_MS = 15000;

/** The first thing a person sees under Identity verification: how many checks ran this month and how they ended, what needs attention, and the latest verifications. Everything here is read from the platform
 * and refreshes by itself. Sandbox tests are counted apart and never mixed into the live numbers. */
export function OverviewSection({ onGo, appId, onAppChange }: { onGo: (tab: string) => void; appId?: string; onAppChange?: (id: string) => void }) {
  const usage = useCellQuery(["verify-api", "overview", "usage"], (api) => api.verifyApi.usage(), { refetchInterval: REFRESH_MS });
  const recent = useCellQuery(["verify-api", "overview", "recent"], (api) => api.verifyApi.results({ limit: 8 }), { refetchInterval: REFRESH_MS });
  const live = useCellQuery(["verify-api", "overview", "go-live"], (api) => api.verifyApi.goLive(), { refetchInterval: REFRESH_MS * 4 });
  const hooks = useCellQuery([...ENDPOINTS_KEY, "overview"], (api) => api.webhooks.endpoints(), { refetchInterval: REFRESH_MS * 2 });
  const [open, setOpen] = useState<string | null>(null);

  const columns: Column<VerifyApiResultRow>[] = [
    { key: "r", header: "Your reference", pinned: true, render: (s) => <span className="text-sm font-semibold text-ink">{s.customer_reference}</span> },
    { key: "c", header: "Country", render: (s) => s.country },
    { key: "m", header: "Where", render: (s) => <Pill tone={s.mode === "sandbox" ? "info" : "neutral"} icon={Info}>{s.mode === "sandbox" ? "Test" : "Live"}</Pill> },
    {
      key: "s",
      header: "State",
      render: (s) => {
        const st = sessionState(s.status);
        return <Pill tone={st.tone} icon={TONE_ICON[st.tone]}>{st.label}</Pill>;
      },
    },
    {
      key: "o",
      header: "Result",
      render: (s) => {
        if (!s.outcome) return <Pill tone="neutral" icon={Info}>Not decided</Pill>;
        const o = outcomeLabel(s.outcome);
        return <Pill tone={o.tone} icon={TONE_ICON[o.tone]}>{o.label}</Pill>;
      },
    },
    { key: "t", header: "Started", render: (s) => when(s.created_at) },
    {
      key: "a",
      header: "Action",
      render: (s) => (
        <Button size="sm" variant="secondary" aria-label={`Open ${s.customer_reference}`} onPress={() => setOpen(s.session_id)}>
          Open
        </Button>
      ),
    },
  ];

  const items = recent.data?.items ?? [];
  const waiting = items.filter((s) => s.mode === "production" && isWaiting(s.status)).length;

  return (
    <div className="space-y-5">
      <QueryView query={usage} loadingRows={2}>
        {(u) => <FigureTiles u={u} />}
      </QueryView>

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <div className="min-w-0 space-y-5">
          <AttentionCard
            notes={
              usage.data
                ? attention({
                    productionOpen: live.data?.grant?.status === "ACTIVE",
                    activeWebhooks: (hooks.data?.items ?? []).filter((e) => e.status === "ACTIVE").length,
                    waiting,
                    inconclusive: usage.data.totals.production.inconclusive,
                    verified: usage.data.totals.production.verified,
                  })
                : []
            }
            onGo={onGo}
          />
          <InsightsSection />
        </div>
        <div className="min-w-0">
          <DeveloperHomeSection onGo={onGo} appId={appId} onAppChange={onAppChange} />
        </div>
      </div>

      <Card
        title="Latest verifications"
        description="The newest first · this list refreshes by itself"
        icon={ShieldCheck}
        padded={false}
        footer={
          <Button size="sm" variant="secondary" onPress={() => onGo("results")}>
            See all and open one
          </Button>
        }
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
      {open ? <ResultDialog id={open} onClose={() => setOpen(null)} onOpenOther={setOpen} /> : null}
    </div>
  );
}

/** The five figures for this month, each on its own tint. Live verifications only; sandbox tests are counted apart. */
function FigureTiles({ u }: { u: VerifyApiUsage }) {
  const p = u.totals.production;
  const tiles = [
    { label: "Started this month", value: String(p.sessions_started), hint: "Live verifications", tint: "bg-warn-bg" },
    { label: "Verified", value: String(p.verified), hint: "Ended verified", tint: "bg-ok-bg" },
    { label: "Not verified", value: String(p.not_verified), hint: "Ended refused", tint: "bg-neutral-bg" },
    { label: "No answer", value: String(p.inconclusive), hint: "Left or ran out of tries", tint: "bg-warn-bg" },
    { label: "Success rate", value: percent(successRate(p)), hint: "Of the verifications that ended", tint: "bg-info-bg" },
  ];
  return (
    <div className="space-y-2">
      <dl className="grid grid-cols-1 gap-3 min-[480px]:grid-cols-2 lg:grid-cols-5">
        {tiles.map((t) => (
          <div key={t.label} className={`rounded-2xl border border-border/60 p-4 shadow-card ${t.tint}`}>
            <dt className="text-xs font-semibold uppercase tracking-wide text-ink-muted">{t.label}</dt>
            <dd className="mt-2 font-display text-3xl font-bold leading-tight tabular text-ink">{t.value}</dd>
            <dd className="mt-1 text-sm text-ink-muted">{t.hint}</dd>
          </div>
        ))}
      </dl>
      {u.totals.sandbox.sessions_started > 0 ? <p className="text-xs text-ink-muted">Not counted above: {u.totals.sandbox.sessions_started} sandbox tests this month.</p> : null}
    </div>
  );
}

const EDGE: Record<Note["tone"], string> = { warn: "border-l-warn-solid", info: "border-l-ink", ok: "border-l-ok-solid" };
const NOTE_ICON: Record<Note["tone"], LucideIcon> = { warn: TriangleAlert, info: Info, ok: Check };

function AttentionRow({ tone, icon: Icon, title, detail, action, actionBelow }: { tone: Note["tone"]; icon: LucideIcon; title: string; detail?: string; action?: React.ReactNode; actionBelow?: boolean }) {
  return (
    <li className={`flex flex-wrap items-center gap-4 rounded-2xl border border-border border-l-4 bg-surface p-4 shadow-sm ${EDGE[tone]}`}>
      <span aria-hidden className="flex size-9 shrink-0 items-center justify-center rounded-full bg-sunken text-ink">
        <Icon className="size-[1.125rem]" />
      </span>
      <div className="min-w-0 flex-1 basis-60">
        <p className="font-semibold text-ink">{title}</p>
        {detail ? <p className="mt-0.5 text-sm text-ink-muted">{detail}</p> : null}
        {actionBelow && action ? <div className="mt-3">{action}</div> : null}
      </div>
      {!actionBelow && action ? <div className="shrink-0">{action}</div> : null}
    </li>
  );
}

/** What needs doing first: the notes worked out from the totals, plus a one-line answer to "what is going wrong?" for the last seven days. The failures answer needs analytics access, so for someone without it (or when it cannot load) it is not shown. */
function AttentionCard({ notes, onGo }: { notes: Note[]; onGo: (tab: string) => void }) {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  const q = useCellQuery(["verify-api", "overview", "failures"], (api) => api.verifyAnalytics.failures(windowParams(defaultWindow(new Date(), tz))), { refetchInterval: REFRESH_MS * 4 });
  const f = q.data;
  if (!notes.length && !f) return null;
  const reasons = f ? f.refusals.filter((r) => !r.suppressed && r.count).length : 0;
  return (
    <Card title="Needs your attention" description="Start here: the most useful things to open first" icon={TriangleAlert}>
      <ul className="space-y-3">
        {notes.map((n) => (
          <AttentionRow
            key={n.title}
            tone={n.tone}
            icon={NOTE_ICON[n.tone]}
            title={n.title}
            detail={n.detail}
            action={
              n.go ? (
                <Button size="sm" variant="secondary" onPress={() => onGo(n.go!.tab)}>
                  {n.go.label}
                </Button>
              ) : null
            }
          />
        ))}
        {f ? (
          <AttentionRow
            tone={f.sessions.total === null || (f.sessions.unfinished ?? 0) === 0 ? "info" : "warn"}
            icon={Search}
            title="Why verifications fail (last 7 days)"
            detail={failureHeadline(f)}
            actionBelow
            action={
              <Link
                className="inline-flex min-h-9 items-center rounded-lg border border-border bg-surface px-3 text-sm font-medium text-ink hover:bg-hover focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:outline-none"
                href="/verify-api/command-center/failures"
              >
                {reasons ? `See the ${reasons} reason${reasons === 1 ? "" : "s"} and what to do about them` : "Open the full breakdown"}
              </Link>
            }
          />
        ) : null}
      </ul>
    </Card>
  );
}
