"use client";

import { Button, DataTable, EmptyState, type Column } from "@zoiko/ui";
import type { VerifyApiResultRow } from "@zoiko/api-client";
import type { LucideIcon } from "lucide-react";
import { Ban, CheckCircle2, Circle, ClipboardList, Clock3, FlaskConical, Info, Radio, Search, ShieldCheck, TrendingUp, TriangleAlert } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";

import { QueryView, useCellQuery } from "@/lib/cell";
import { defaultWindow, failureHeadline, windowParams } from "@/features/command-center/logic";

import { InsightsSection } from "./insights";
import { attention, isWaiting, percent, successRate, type Note } from "./overview-logic";
import { ResultDialog } from "./results";
import { outcomeLabel } from "./results-logic";
import { ENDPOINTS_KEY } from "./shared";
import { sessionState, type SessionTone } from "./test-lab-logic";
import { FigureTile, NoteBox, Pill, SectionCard, type Tone } from "./verify-dashboard-ui";

const when = (iso: string | null | undefined): string => (iso ? new Date(iso).toLocaleString("en-GB") : "-");
const REFRESH_MS = 15000;

const TONE: Record<SessionTone, Tone> = { neutral: "neutral", info: "brand", ok: "ok", warn: "warn", danger: "danger" };
const TONE_ICON: Record<Tone, LucideIcon> = { neutral: Circle, brand: Clock3, ok: CheckCircle2, warn: TriangleAlert, danger: Ban };

/** The first thing a person sees under Identity verification: how many checks ran this month and how they ended, what needs attention, and the latest verifications. Everything here is read from the platform
 * and refreshes by itself. Sandbox tests are counted apart and never mixed into the live numbers. `side` is shown in the right-hand column beside the attention notes and the charts. */
export function OverviewSection({ onGo, side }: { onGo: (tab: string) => void; side?: ReactNode }) {
  const usage = useCellQuery(["verify-api", "overview", "usage"], (api) => api.verifyApi.usage(), { refetchInterval: REFRESH_MS });
  const recent = useCellQuery(["verify-api", "overview", "recent"], (api) => api.verifyApi.results({ limit: 8 }), { refetchInterval: REFRESH_MS });
  const live = useCellQuery(["verify-api", "overview", "go-live"], (api) => api.verifyApi.goLive(), { refetchInterval: REFRESH_MS * 4 });
  const hooks = useCellQuery([...ENDPOINTS_KEY, "overview"], (api) => api.webhooks.endpoints(), { refetchInterval: REFRESH_MS * 2 });
  const [open, setOpen] = useState<string | null>(null);

  const columns: Column<VerifyApiResultRow>[] = [
    { key: "r", header: "Your reference", pinned: true, render: (s) => <span className="font-mono text-xs font-semibold text-ink">{s.customer_reference}</span> },
    { key: "c", header: "Country", render: (s) => s.country },
    {
      key: "m",
      header: "Where",
      render: (s) =>
        s.mode === "sandbox" ? (
          <Pill tone="neutral" icon={FlaskConical}>
            Test
          </Pill>
        ) : (
          <Pill tone="neutral" icon={Radio}>
            Live
          </Pill>
        ),
    },
    {
      key: "s",
      header: "State",
      render: (s) => {
        const st = sessionState(s.status);
        const t = TONE[st.tone];
        return (
          <Pill tone={t} icon={TONE_ICON[t]}>
            {st.label}
          </Pill>
        );
      },
    },
    {
      key: "o",
      header: "Result",
      render: (s) => {
        if (!s.outcome)
          return (
            <Pill tone="neutral" icon={Circle}>
              Not decided
            </Pill>
          );
        const o = outcomeLabel(s.outcome);
        const t = TONE[o.tone];
        return (
          <Pill tone={t} icon={TONE_ICON[t]}>
            {o.label}
          </Pill>
        );
      },
    },
    { key: "t", header: "Started", render: (s) => <span className="text-xs text-ink-muted">{when(s.created_at)}</span> },
    {
      key: "x",
      header: "",
      render: (s) => (
        <Button size="xs" variant="secondary" onPress={() => setOpen(s.session_id)}>
          Open
        </Button>
      ),
    },
  ];

  return (
    <div className="space-y-5">
      <QueryView query={usage} loadingRows={2}>
        {(u) => {
          const p = u.totals.production;
          return (
            <>
              <div className="grid grid-cols-1 gap-3 min-[480px]:grid-cols-2 lg:grid-cols-5">
                <FigureTile tone="brand" icon={ShieldCheck} label="Started this month" value={p.sessions_started} hint="Live verifications" />
                <FigureTile tone="ok" icon={CheckCircle2} label="Verified" value={p.verified} hint="Ended verified" />
                <FigureTile tone="neutral" icon={Ban} label="Not verified" value={p.not_verified} hint="Ended refused" />
                <FigureTile tone="warn" icon={TriangleAlert} label="No answer" value={p.inconclusive} hint="Left or ran out of tries" />
                <FigureTile tone="ok" icon={TrendingUp} label="Success rate" value={percent(successRate(p))} hint="Of the verifications that ended" />
              </div>
              {u.totals.sandbox.sessions_started > 0 ? (
                <p className="text-xs text-ink-muted">Not counted above: {u.totals.sandbox.sessions_started} sandbox tests this month.</p>
              ) : null}
            </>
          );
        }}
      </QueryView>

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]">
        <div className="min-w-0 space-y-5">
          <SectionCard icon={TriangleAlert} title="Needs your attention" description="Start here: the most useful things to open first.">
            <AttentionNotes
              notes={
                usage.data
                  ? attention({
                      productionOpen: live.data?.grant?.status === "ACTIVE",
                      activeWebhooks: (hooks.data?.items ?? []).filter((e) => e.status === "ACTIVE").length,
                      waiting: (recent.data?.items ?? []).filter((s) => s.mode === "production" && isWaiting(s.status)).length,
                      inconclusive: usage.data.totals.production.inconclusive,
                      verified: usage.data.totals.production.verified,
                    })
                  : []
              }
              onGo={onGo}
            />
          </SectionCard>
          <InsightsSection />
        </div>
        {side ? <div className="min-w-0 xl:sticky xl:top-4">{side}</div> : null}
      </div>

      <SectionCard
        icon={ClipboardList}
        title="Latest verifications"
        description="The newest first. This list refreshes by itself."
        actions={
          <Button size="sm" variant="secondary" onPress={() => onGo("results")}>
            See all and open one
          </Button>
        }
        flush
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
      </SectionCard>
      {open ? <ResultDialog id={open} onClose={() => setOpen(null)} onOpenOther={setOpen} /> : null}
    </div>
  );
}

const NOTE_ICON: Record<Note["tone"], LucideIcon> = { warn: TriangleAlert, info: Info, ok: CheckCircle2 };

/** The attention notes, then the seven-day "why they fail" line. A quiet week says so rather than leaving the card empty. */
function AttentionNotes({ notes, onGo }: { notes: Note[]; onGo: (tab: string) => void }) {
  const ordered = [...notes.filter((n) => n.tone === "warn"), ...notes.filter((n) => n.tone !== "warn")];
  return (
    <div className="space-y-3">
      {ordered.map((n) => (
        <NoteBox
          key={n.text}
          tone={n.tone}
          icon={NOTE_ICON[n.tone]}
          title={n.text}
          action={
            n.go ? (
              <Button size="xs" variant="secondary" onPress={() => onGo(n.go!.tab)}>
                {n.go.label}
              </Button>
            ) : undefined
          }
        />
      ))}
      <WhyTheyFail />
      {ordered.length === 0 ? <p className="text-sm text-ink-muted">Nothing needs your attention right now.</p> : null}
    </div>
  );
}

/** A one-line answer to "what is going wrong?" for the last seven days, linking to the full view. It needs analytics access, so for someone without it (or when it cannot load) it simply is not shown. */
function WhyTheyFail() {
  const router = useRouter();
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  const q = useCellQuery(["verify-api", "overview", "failures"], (api) => api.verifyAnalytics.failures(windowParams(defaultWindow(new Date(), tz))), { refetchInterval: REFRESH_MS * 4 });
  if (!q.data) return null;
  const f = q.data;
  const worst = f.refusals.filter((r) => !r.suppressed && r.count).length;
  return (
    <NoteBox tone={f.sessions.total === null || (f.sessions.unfinished ?? 0) === 0 ? "info" : "warn"} icon={Search} title="Why verifications fail (last 7 days)">
      <p>{failureHeadline(f)}</p>
      <div className="mt-2">
        <Button size="xs" variant="secondary" onPress={() => router.push("/verify-api/command-center/failures")}>
          {worst ? `See the ${worst} reason${worst === 1 ? "" : "s"} and what to do about them` : "Open the full breakdown"}
        </Button>
      </div>
    </NoteBox>
  );
}
