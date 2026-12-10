"use client";

import { useQueryClient } from "@tanstack/react-query";
import type { VerifyApiResultRow, VerifyApiSession } from "@zoiko/api-client";
import { Badge, Banner, Button, Card, DataTable, Dialog, EmptyState, Select, TextField, type Column } from "@zoiko/ui";
import { Check, ClipboardList, Info, Search, TriangleAlert } from "lucide-react";
import { useState } from "react";

import { ApiErrorView, QueryView, useCellMutation, useCellQuery } from "@/lib/cell";
import { DailyChart } from "@/features/command-center/charts";
import { defaultWindow, failureHeadline, windowParams } from "@/features/command-center/logic";
import { HeroBanner, Pill, TONE_ICON, type HeroStat } from "@/features/command-center/parts";

import { recentSummary } from "./overview-logic";
import { checkLabel, cleanReference, ENVIRONMENT_FILTERS, historyLines, outcomeLabel, riskLevel, scoreLine, STATUS_FILTERS } from "./results-logic";
import { RiskGraph } from "./risk-graph";
import { SessionPhotographs } from "./session-photographs";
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
  const [open, setOpen] = useState<string | null>(null);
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
                onRowAction={(s) => setOpen(s.session_id)}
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
      {open ? <ResultDialog id={open} onClose={() => setOpen(null)} onOpenOther={setOpen} /> : null}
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
        <DailyChart days={q.data.daily} caption="Verifications started per day, by how they ended" />
        <p className="mt-3 text-sm text-ink-muted">Search the verifications your applications started and open one to see how it was decided.</p>
      </Card>
    </section>
  );
}

export function ResultDialog({ id, onClose, onOpenOther }: { id: string; onClose: () => void; onOpenOther: (id: string) => void }) {
  const qc = useQueryClient();
  const q = useCellQuery([...KEY, "one", id], (api) => api.verifyApi.result(id));
  const [made, setMade] = useState<VerifyApiSession | null>(null);
  const recheck = useCellMutation((api) => api.verifyApi.recheck(id), {
    onSuccess: (s) => {
      setMade(s);
      void qc.invalidateQueries({ queryKey: KEY });
    },
  });
  return (
    <Dialog isOpen onOpenChange={(o) => !o && onClose()} title="Verification result" description="The result, how it was decided, and, only where photographs are kept, the photographs themselves, opened under a recorded reason. Never a score." size="lg" footer={<Button onPress={onClose}>Close</Button>}>
      <QueryView query={q}>
        {(d) => (
          <div className="space-y-5">
            {(() => {
              const latest = [...d.decisions].sort((x, y) => y.decision_version - x.decision_version)[0];
              const o = latest ? outcomeLabel(latest.outcome) : null;
              const good = o?.tone === "ok";
              return (
                <section aria-label="Result" className={`rounded-2xl border-2 p-4 sm:p-5 ${good ? "border-ok-solid bg-ok-bg" : o?.tone === "warn" ? "border-warn-fg bg-warn-bg" : "border-border bg-sunken"}`}>
                  <p className="text-xs font-semibold uppercase tracking-wide text-ink-muted">Result</p>
                  <p className="mt-1 text-base font-semibold text-ink">{o ? o.label : "Not decided yet"}</p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {latest?.risk ? <Badge tone={riskLevel(latest.risk.level).tone}>{riskLevel(latest.risk.level).label}</Badge> : null}
                    {latest?.sandbox ? <Badge tone="info">Sandbox test</Badge> : <Badge tone="neutral">Live</Badge>}
                  </div>
                </section>
              );
            })()}
            <div className="grid gap-3 sm:grid-cols-2">
              {[
                ["Started", when(d.created_at), "border-l-brand-500"],
                ["State", sessionState(d.status).label, "border-l-warn-fg"],
                ["Your reference", d.customer_reference, "border-l-ok-solid"],
                ["Application", d.application_name, "border-l-sky-400"],
              ].map(([k, x, c]) => (
                <div key={k} className={`rounded-xl border border-border border-l-4 bg-surface p-3 shadow-sm ${c}`}>
                  <p className="text-xs font-semibold uppercase tracking-wide text-ink-muted">{k}</p>
                  <p className="break-words text-sm font-medium text-ink">{x}</p>
                </div>
              ))}
            </div>
            {d.recheck_of ? (
              <p className="text-sm text-ink-muted">This is a recheck of an earlier verification. <Button size="xs" variant="secondary" onPress={() => onOpenOther(d.recheck_of!)}>Open the earlier check</Button></p>
            ) : null}
            <section aria-label="Decisions" className="space-y-3 rounded-xl border border-border bg-surface p-3 shadow-sm sm:p-4">
              <h3 className="text-sm font-semibold text-ink">How it was decided</h3>
              {d.decisions.length === 0 ? (
                <p className="text-sm text-ink-muted">No decision yet.</p>
              ) : (
                <>
                  <ul className="space-y-1 rounded-lg bg-sunken p-3 text-sm">
                    {historyLines(d.decisions).map((l) => (
                      <li key={l.id} className={l.current ? "font-medium text-ink" : "text-ink-muted"}>
                        {l.text}
                      </li>
                    ))}
                  </ul>
                  {(() => {
                    const latest = [...d.decisions].sort((a, b) => b.decision_version - a.decision_version)[0]!;
                    const o = outcomeLabel(latest.outcome);
                    return (
                      <div className="space-y-2 rounded-xl border border-border bg-sunken p-3 text-sm sm:p-4">
                        <div className="flex items-center gap-2">
                          <Badge tone={o.tone}>{o.label}</Badge>
                          {latest.sandbox ? <Badge tone="info">Sandbox test</Badge> : null}
                          <span className="text-xs text-ink-muted">{when(latest.completed_at)}</span>
                        </div>
                        <ul className="grid gap-2 text-xs text-ink-muted sm:grid-cols-2">
                          {latest.checks.map((c) => (
                            <li key={c.method} className={`rounded-lg border px-3 py-2 ${String(c.result).toLowerCase() === "pass" ? "border-ok-solid/30 bg-ok-bg" : "border-border bg-sunken"}`}>
                              {checkLabel(c.method)}: {c.result}
                              {scoreLine(c) ? <span className="ml-2 font-medium text-ink">{scoreLine(c)}</span> : null}
                            </li>
                          ))}
                        </ul>
                        {latest.reason_codes.length ? <p className="text-xs text-ink-muted">Reasons: {latest.reason_codes.join(", ")}</p> : null}
                        {latest.risk ? <RiskGraph risk={latest.risk} checks={latest.checks} /> : null}
                      </div>
                    );
                  })()}
                </>
              )}
            </section>
            <SessionPhotographs sessionId={id} />
            {d.rechecks.length ? (
              <section aria-label="Rechecks" className="space-y-2 rounded-xl border border-border bg-surface p-3 shadow-sm sm:p-4">
                <h3 className="text-sm font-semibold text-ink">Rechecks</h3>
                <ul className="space-y-1 text-sm">
                  {d.rechecks.map((r) => (
                    <li key={r.session_id} className="flex items-center gap-2">
                      <Badge tone={sessionState(r.status).tone}>{sessionState(r.status).label}</Badge>
                      <span className="text-xs text-ink-muted">{when(r.created_at)}</span>
                      <Button size="xs" variant="secondary" onPress={() => onOpenOther(r.session_id)}>
                        Open
                      </Button>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
            {made?.launch_url ? (
              <Banner tone="info" title="Send this link to your customer">
                <a className="break-all text-brand-600 underline" href={made.launch_url} target="_blank" rel="noreferrer noopener">
                  {made.launch_url}
                </a>{" "}
                It is shown only now and stops working after 30 minutes or when the check is finished.
              </Banner>
            ) : null}
            <div className="flex flex-wrap items-center gap-3">
              <Button size="sm" isDisabled={!d.can_recheck || recheck.isPending} pending={recheck.isPending} onPress={() => recheck.mutate(undefined)}>
                Start a recheck
              </Button>
              {!d.can_recheck ? <span className="text-xs text-ink-muted">A recheck can start once this verification has ended.</span> : null}
            </div>
            {recheck.error ? <ApiErrorView error={recheck.error} title="The recheck was not started" onRetry={() => recheck.reset()} /> : null}
          </div>
        )}
      </QueryView>
    </Dialog>
  );
}
