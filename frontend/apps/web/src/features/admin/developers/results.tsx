"use client";

import type { VerifyApiResultRow } from "@zoiko/api-client";
import { Button, Card, DataTable, EmptyState, Select, TextField, type Column } from "@zoiko/ui";
import { Check, ClipboardList, Info, Search, TriangleAlert } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { QueryView, useCellQuery } from "@/lib/cell";
import { DailyChart } from "@/features/command-center/charts";
import { defaultWindow, failureHeadline, windowParams } from "@/features/command-center/logic";
import { HeroBanner, Pill, TONE_ICON, type HeroStat } from "@/features/command-center/parts";

import { recentSummary } from "./overview-logic";
import { cleanReference, ENVIRONMENT_FILTERS, outcomeLabel, riskLevel, STATUS_FILTERS } from "./results-logic";
import { sessionState } from "./test-lab-logic";

const KEY = ["verify-api", "results"];
const when = (iso: string | null | undefined): string => (iso ? new Date(iso).toLocaleString("en-GB") : "-");

const DOT: Record<"ok" | "warn" | "info" | "neutral" | "danger", string> = { ok: "bg-ok-solid", warn: "bg-warn-solid", danger: "bg-danger-solid", info: "bg-brand-500", neutral: "bg-ink-subtle" };

/** The dark banner above the tabs on Verifications & usage: what the newest verifications add up to. It shares the Overview's request for the eight newest, so the two always agree. */
export function ResultsHero() {
  const q = useCellQuery(["verify-api", "overview", "recent"], (api) => api.verifyApi.results({ limit: 8 }), { refetchInterval: 15000 });
  if (!q.data) return null;
  const r = recentSummary(q.data.items);
  const stats: HeroStat[] = q.data.items.length
    ? [
        { key: "finished", value: String(r.finished), label: "Finished", icon: Check, tone: "ok" },
        { key: "waiting", value: String(r.waiting), label: "With the customer", icon: Info, tone: "brand" },
        { key: "none", value: String(r.noAnswer), label: "No answer", icon: TriangleAlert, tone: "warn" },
      ]
    : [];
  return <HeroBanner title={r.title} body={r.body} stats={stats} />;
}

/** Every verification your applications have started (CR-155): search by application, state or your customer's reference, open one to see how it was decided, and start a recheck. You see only the result:
 * which checks passed and why, and the face similarity (for these signed-in administrators only), never a photograph or a document. */
export function ResultsCard() {
  const [app, setApp] = useState("");
  const [environment, setEnvironment] = useState("");
  const [status, setStatus] = useState("");
  const [reference, setReference] = useState("");
  const [chip, setChip] = useState("");
  const [cursors, setCursors] = useState<string[]>([]); // the pages already passed, so Back works
  const router = useRouter();
  const cursor = cursors[cursors.length - 1];
  const apps = useCellQuery(["verify-api", "applications"], (api) => api.verifyApi.applications());
  const query = { application_id: app || undefined, environment: environment || undefined, status: status || undefined, customer_reference: cleanReference(reference), cursor, limit: 10 };
  const q = useCellQuery([...KEY, query], (api) => api.verifyApi.results(query));
  const reset = () => setCursors([]);
  const filtered = app !== "" || environment !== "" || status !== "" || reference !== "" || chip !== "";
  const clear = () => {
    setApp("");
    setEnvironment("");
    setStatus("");
    setReference("");
    setChip("");
    reset();
  };
  const columns: Column<VerifyApiResultRow>[] = [
    { key: "r", header: "Your reference", pinned: true, render: (s) => <span className="text-sm font-semibold text-ink">{s.customer_reference}</span> },
    { key: "a", header: "Application", render: (s) => s.application_name },
    { key: "e", header: "Where", render: (s) => <Pill tone={s.mode === "sandbox" ? "info" : "neutral"} icon={Info}>{s.mode === "sandbox" ? "Sandbox test" : "Live"}</Pill> },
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
    {
      key: "k",
      header: "Risk",
      render: (s) => {
        if (!s.risk_level) return <span className="text-sm text-ink-muted">-</span>;
        const r = riskLevel(s.risk_level);
        return <Pill tone={r.tone} icon={TONE_ICON[r.tone]}>{r.label}</Pill>;
      },
    },
    { key: "f", header: "Started", render: (s) => when(s.created_at) },
  ];
  const items = q.data?.items ?? [];
  const label = (s: VerifyApiResultRow) => sessionState(s.status).label;
  const groups = [...new Set(items.map(label))];
  const rows = chip ? items.filter((s) => label(s) === chip) : items;
  const count = (g: string) => items.filter((s) => label(s) === g).length;
  return (
    <div className="space-y-5">
      <AtAGlance />
      <Card
        title="Verifications"
        icon={ClipboardList}
        description={q.data ? (chip ? `Showing ${rows.length} of ${items.length} on this page` : `Showing all ${items.length} on this page`) : "Loading the verifications"}
        padded={false}
      >
        {items.length ? (
          <div role="group" aria-label="Quick filters" className="flex flex-wrap gap-2 border-b border-border px-5 py-3">
            {["", ...groups].map((g) => {
              const on = chip === g;
              const tone = g ? sessionState(items.find((s) => label(s) === g)!.status).tone : null;
              return (
                <button
                  key={g || "all"}
                  type="button"
                  aria-pressed={on}
                  onClick={() => setChip(g)}
                  className={`inline-flex min-h-9 items-center gap-2 rounded-full border px-3.5 text-sm focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:outline-none ${on ? "border-2 border-ink bg-surface font-semibold text-ink" : "border-border bg-surface text-ink hover:bg-hover"}`}
                >
                  <span aria-hidden className={`size-2 rounded-full ${tone ? DOT[tone] : "bg-ink"}`} />
                  {g || "All"}
                  <span className="tabular rounded-full bg-sunken px-1.5 text-xs text-ink-muted">{g ? count(g) : items.length}</span>
                </button>
              );
            })}
          </div>
        ) : null}
        <div className="flex flex-wrap items-end gap-3 border-b border-border px-5 py-4">
          <div className="grid flex-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Select label="Application" options={[{ id: "", label: "All applications" }, ...(apps.data?.items ?? []).map((a) => ({ id: a.application_id, label: a.name }))]} value={app} onChange={(v) => (setApp(v), reset())} />
            <Select label="Where" options={ENVIRONMENT_FILTERS} value={environment} onChange={(v) => (setEnvironment(v), reset())} />
            <Select label="State" options={STATUS_FILTERS} value={status} onChange={(v) => (setStatus(v), reset())} />
            <TextField label="Your reference" description="Exactly as you sent it" value={reference} onChange={(v) => (setReference(v), reset())} />
          </div>
          <Button size="sm" variant="secondary" isDisabled={!filtered} onPress={clear}>
            Clear filters
          </Button>
        </div>
        <QueryView query={q}>
          {(page) => (
            <div className="px-5 pb-5 pt-2">
              <DataTable<VerifyApiResultRow>
                caption="Verifications"
                columns={columns}
                rows={rows}
                rowKey={(s) => s.session_id}
                onRowAction={(s) => router.push(`/verify-api/results/${s.session_id}`)}
                empty={
                  <EmptyState title="No verifications found" icon={ClipboardList} compact>
                    Change the filters, or make a test verification in an application&apos;s Test Lab.
                  </EmptyState>
                }
              />
              <div className="mt-3 flex justify-between gap-2">
                <Button size="sm" variant="secondary" isDisabled={cursors.length === 0} onPress={() => setCursors(cursors.slice(0, -1))}>
                  Newer
                </Button>
                <Button size="sm" variant="secondary" isDisabled={!page.next_cursor} onPress={() => page.next_cursor && setCursors([...cursors, page.next_cursor])}>
                  Older
                </Button>
              </div>
            </div>
          )}
        </QueryView>
      </Card>
    </div>
  );
}

/** The last seven days before the list: one sentence saying what happened, and sessions per day by how they ended. It needs analytics access, so for someone without it (or when it cannot load) it is simply not shown. */
function AtAGlance() {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  const w = defaultWindow(new Date(), tz);
  const q = useCellQuery(["verify-api", "results", "glance", w], (api) => api.verifyAnalytics.failures(windowParams(w)));
  if (!q.data) return null;
  const worry = (q.data.sessions.unfinished ?? 0) > 0;
  return (
    <section aria-label="Last seven days" className="space-y-5">
      <div className={`flex items-start gap-3 rounded-2xl border p-4 text-sm ${worry ? "border-warn-fg/30 bg-warn-bg" : "border-border bg-sunken"}`}>
        <TriangleAlert aria-hidden className={`mt-0.5 size-5 shrink-0 ${worry ? "text-warn-fg" : "text-ink-muted"}`} />
        <p className="text-ink">
          <span className="font-bold uppercase">What this window shows</span> {failureHeadline(q.data)}
        </p>
      </div>
      <Card title="Results" description="Verifications started per day, by how they ended" icon={Search}>
        <DailyChart days={q.data.daily} range={w} caption="Verifications started per day, by how they ended" />
        <p className="mt-3 text-sm text-ink-muted">Search the verifications your applications started and open one to see how it was decided.</p>
      </Card>
    </section>
  );
}
