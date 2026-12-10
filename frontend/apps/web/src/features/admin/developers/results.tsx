"use client";

import { useQueryClient } from "@tanstack/react-query";
import type { VerifyApiResultRow, VerifyApiSession } from "@zoiko/api-client";
import { Badge, Banner, Button, Card, DataTable, Dialog, EmptyState, Select, TextField, type Column } from "@zoiko/ui";
import { ClipboardList } from "lucide-react";
import { useState } from "react";

import { ApiErrorView, QueryView, useCellMutation, useCellQuery } from "@/lib/cell";
import { DailyChart } from "@/features/command-center/charts";
import { defaultWindow, failureHeadline, windowParams } from "@/features/command-center/logic";
import { Hero } from "@/features/command-center/parts";

import { checkLabel, cleanReference, ENVIRONMENT_FILTERS, historyLines, outcomeLabel, riskLevel, scoreLine, STATUS_FILTERS } from "./results-logic";
import { RiskGraph } from "./risk-graph";
import { SessionPhotographs } from "./session-photographs";
import { sessionState } from "./test-lab-logic";

const KEY = ["verify-api", "results"];
const when = (iso: string | null | undefined): string => (iso ? new Date(iso).toLocaleString("en-GB") : "-");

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
  const columns: Column<VerifyApiResultRow>[] = [
    { key: "r", header: "Your reference", pinned: true, render: (s) => <span className="font-mono text-xs">{s.customer_reference}</span> },
    { key: "a", header: "Application", render: (s) => s.application_name },
    { key: "e", header: "Where", render: (s) => <Badge tone={s.mode === "sandbox" ? "info" : "warn"}>{s.mode === "sandbox" ? "Sandbox test" : "Live"}</Badge> },
    { key: "s", header: "State", render: (s) => <Badge tone={sessionState(s.status).tone}>{sessionState(s.status).label}</Badge> },
    { key: "o", header: "Result", render: (s) => (s.outcome ? <Badge tone={outcomeLabel(s.outcome).tone}>{outcomeLabel(s.outcome).label}</Badge> : <span className="text-xs text-ink-muted">Not decided</span>) },
    { key: "k", header: "Risk", render: (s) => (s.risk_level ? <Badge tone={riskLevel(s.risk_level).tone}>{riskLevel(s.risk_level).label}</Badge> : <span className="text-xs text-ink-muted">-</span>) },
    { key: "f", header: "Started", render: (s) => when(s.created_at) },
    { key: "d", header: "Finished", render: (s) => when(s.completed_at) },
  ];
  return (
    <Card title="Results" description="Search the verifications your applications started and open one to see how it was decided." padded={false} className="rounded-2xl shadow-sm">
      <div className="space-y-4 p-3 sm:p-5">
        <AtAGlance />
        <div className="grid gap-3 rounded-xl border border-border bg-sunken p-3 sm:grid-cols-2 sm:p-4 lg:grid-cols-4">
          <Select label="Application" options={[{ id: "", label: "All applications" }, ...(apps.data?.items ?? []).map((a) => ({ id: a.application_id, label: a.name }))]} value={app} onChange={(v) => (setApp(v), reset())} />
          <Select label="Where" options={ENVIRONMENT_FILTERS} value={environment} onChange={(v) => (setEnvironment(v), reset())} />
          <Select label="State" options={STATUS_FILTERS} value={status} onChange={(v) => (setStatus(v), reset())} />
          <TextField label="Your reference" description="Exactly as you sent it" value={reference} onChange={(v) => (setReference(v), reset())} />
        </div>
        <QueryView query={q}>
          {(page) => {
            const label = (s: VerifyApiResultRow) => sessionState(s.status).label;
            const groups = [...new Set(page.items.map(label))];
            const rows = chip ? page.items.filter((s) => label(s) === chip) : page.items;
            const count = (g: string) => page.items.filter((s) => label(s) === g).length;
            return (
            <>
              <Hero
                title={`Showing ${page.items.length} recent verifications${groups.length ? `: ${groups.map((g) => `${count(g)} ${g.toLowerCase()}`).join(", ")}` : ""}.`}
                text="Select a row to see how it was decided. Use the quick filters to narrow the list."
                tiles={groups.slice(0, 3).map((g, i) => ({ value: String(count(g)), label: g, tone: (["ok", "info", "warn"] as const)[i] ?? "neutral" }))}
              />
              <div role="group" aria-label="Quick filters" className="flex flex-wrap gap-2">
                {["", ...groups].map((g) => (
                  <button key={g || "all"} type="button" aria-pressed={chip === g} onClick={() => setChip(g)} className={`rounded-full border px-3 py-1 text-sm ${chip === g ? "border-brand-600 bg-brand-500/10 font-medium text-ink" : "border-border bg-surface text-ink-muted"}`}>
                    {g || "All"} <span className="tabular ml-1 text-xs">{g ? count(g) : page.items.length}</span>
                  </button>
                ))}
              </div>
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
              <div className="flex justify-between gap-2 sm:justify-end">
                <Button size="sm" variant="secondary" isDisabled={cursors.length === 0} onPress={() => setCursors(cursors.slice(0, -1))}>
                  Newer
                </Button>
                <Button size="sm" variant="secondary" isDisabled={!page.next_cursor} onPress={() => page.next_cursor && setCursors([...cursors, page.next_cursor])}>
                  Older
                </Button>
              </div>
            </>
            );
          }}
        </QueryView>
      </div>
      {open ? <ResultDialog id={open} onClose={() => setOpen(null)} onOpenOther={setOpen} /> : null}
    </Card>
  );
}

/** The last seven days before the list: one sentence saying what happened, and sessions per day by how they ended. It needs analytics access, so for someone without it (or when it cannot load) it is simply not shown. */
function AtAGlance() {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  const w = defaultWindow(new Date(), tz);
  const q = useCellQuery(["verify-api", "results", "glance", w], (api) => api.verifyAnalytics.failures(windowParams(w)));
  if (!q.data) return null;
  return (
    <section aria-label="Last seven days" className="space-y-4 rounded-2xl border border-border bg-surface p-3 shadow-sm sm:p-5">
      <p className="rounded-xl border border-warn-fg/30 bg-warn-bg px-4 py-3 text-sm font-medium text-ink">{failureHeadline(q.data)}</p>
      <DailyChart days={q.data.daily} caption="Verifications started per day, by how they ended" />
    </section>
  );
}

function ResultDialog({ id, onClose, onOpenOther }: { id: string; onClose: () => void; onOpenOther: (id: string) => void }) {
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
