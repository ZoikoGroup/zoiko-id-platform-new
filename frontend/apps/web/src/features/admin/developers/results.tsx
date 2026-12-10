"use client";

import type { VerifyApiResultRow } from "@zoiko/api-client";
import { Badge, Button, Card, DataTable, EmptyState, Select, TextField, type Column } from "@zoiko/ui";
import { ClipboardList } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { QueryView, useCellQuery } from "@/lib/cell";
import { DailyChart } from "@/features/command-center/charts";
import { defaultWindow, failureHeadline, windowParams } from "@/features/command-center/logic";

import { cleanReference, ENVIRONMENT_FILTERS, outcomeLabel, riskLevel, STATUS_FILTERS } from "./results-logic";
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
  const router = useRouter();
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
                onRowAction={(s) => router.push(`/verify-api/results/${s.session_id}`)}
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
