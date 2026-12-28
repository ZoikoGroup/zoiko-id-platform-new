"use client";

import type { UseQueryResult } from "@tanstack/react-query";
import type { VerifyAnalytics as VA } from "@zoiko/api-client";
import { Banner, Button, Card, Code, TextField } from "@zoiko/ui";
import { Camera, Check, CircleCheck, ClipboardCheck, GitBranch, Hourglass, Info, Layers, ListChecks, Lock, Search, Settings2, ShieldCheck, TriangleAlert, Users, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { ApiErrorView, QueryView, useCellMutation, useCellQuery } from "@/lib/cell";
import { SessionPhotographs } from "@/features/admin/developers/session-photographs";
import { riskLevel } from "@/features/admin/developers/results-logic";

import { ago, countText, failureHeadline, failureSummary, rowLabel, scheduleProblem, splitRefusals, stageShares, windowParams, type WindowState } from "./logic";
import { DailyChart } from "./charts";
import { Count, denied, Figures, FigureTile, Freshness, Hero, HeroBanner, Pill, Tile, Tiles, Withheld, type HeroStat } from "./parts";

type Props = { w: WindowState };
const SESSION = ["M01", "M02", "M03", "M04", "M05", "M06", "M07", "M08", "M09", "M10"];

function useQ(w: WindowState, metric_ids: string[], extra: Partial<VA.QueryIn> = {}) {
  const body: VA.QueryIn = { ...windowParams(w), metric_ids, ...extra };
  return useCellQuery(["verify-analytics", "query", body], (api) => api.verifyAnalytics.query(body));
}

function pick(r: VA.QueryResult, id: string): VA.Governed | undefined {
  return r.results.find((g) => g.metric_id === id);
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Card className="rounded-2xl shadow-sm">
      <h2 className="mb-4 border-b border-border pb-3 text-base font-semibold text-ink">{title}</h2>
      {children}
    </Card>
  );
}

function Loaded<T>({ q, children }: { q: UseQueryResult<T>; children: (d: T) => React.ReactNode }) {
  if (q.isError && denied(q.error)) return <Withheld error={q.error} />;
  return <QueryView query={q}>{children}</QueryView>;
}

export function useOverview(w: WindowState) {
  return useCellQuery(["verify-analytics", "overview", w], (api) => api.verifyAnalytics.overview(windowParams(w)));
}

/** The dark summary banner. It shares the overview request, and draws nothing while that loads or if it is refused (the view below says why). */
export function OverviewHero({ w }: Props) {
  const q = useOverview(w);
  return q.data ? <Hero o={q.data} /> : null;
}

/** Where the figures come from and how fresh they are. */
export function OverviewNotice({ w }: Props) {
  const q = useOverview(w);
  return q.data ? <Freshness quality={q.data.quality} sources={q.data.freshness} scope={q.data.scope} /> : null;
}

/** WF-02.01 */
export function OverviewView({ w }: Props) {
  const q = useOverview(w);
  return (
    <Loaded q={q}>
      {(o) => (
        <div className="space-y-5">
          <Tiles>
            {o.tiles.map((g) => (
              <Tile key={g.metric_id} g={g} dataLabel={o.scope.data_label} />
            ))}
          </Tiles>
          <DailyPanel w={w} />
          <div className="grid gap-5 lg:grid-cols-2 [&>*]:min-w-0">
            <Card title="Where sessions stand now" description="Sessions by current state" icon={Layers}>
              <StateRows rows={o.decisions} />
              <p className="mt-3 text-sm text-ink-muted">A review decision is never counted as approved, and the business&apos;s own account decision is not a Zoiko state.</p>
            </Card>
            <Card title="Review timeliness" description="Review SLA breach" icon={ClipboardCheck}>
              <Tile g={o.review} dataLabel={o.scope.data_label} />
              <p className="mt-3 text-sm text-ink-muted">{`${String(o.review.open_reviews ?? 0)} open reviews`}</p>
            </Card>
          </div>
          <p className="text-sm text-ink-muted">
            Reference <Code>{o.query_fingerprint.slice(0, 16)}</Code> · Cases are opened in <Link className="underline" href="/admin/idv-cases">Verification cases</Link>.
          </p>
        </div>
      )}
    </Loaded>
  );
}

/** Sessions by current state, one row each; a group too small to show safely says "Withheld" and is never drawn as zero. */
function StateRows({ rows }: { rows: VA.Row[] }) {
  if (!rows.length) return <p className="text-sm text-ink-muted">Sessions by current state: no recorded events in this window. Widen the dates or clear the Market box.</p>;
  return (
    <table className="w-full text-sm">
      <caption className="sr-only">Sessions by current state</caption>
      <thead className="sr-only">
        <tr><th scope="col">State</th><th scope="col">Sessions</th></tr>
      </thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={`${String(r.state)}-${i}`} className="border-t border-border first:border-t-0">
            <th scope="row" className="py-3 text-left text-base font-medium text-ink">{rowLabel(r, "state")}</th>
            <td className="py-3 text-right">
              {r.suppressed === true || typeof r.count !== "number" ? <Pill tone="neutral" icon={Lock}>Withheld</Pill> : <span className="font-display text-lg font-bold tabular text-ink">{countText(r.count)}</span>}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Sessions per day by how they ended: the first thing to look at, so it sits right under the headline figures. */
function DailyPanel({ w }: Props) {
  const q = useFailures(w);
  return (
    <Card
      title="Sessions per day"
      description="Sessions started per day, by how they ended"
      icon={Search}
      actions={
        <Link href="/verify-api/command-center/failures" className="inline-flex min-h-9 items-center rounded-lg border border-border bg-surface px-3 text-sm font-medium text-ink hover:bg-hover focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:outline-none">
          Why sessions do not finish
        </Link>
      }
    >
      <Loaded q={q}>{(f) => <DailyChart days={f.daily} range={w} caption="Sessions started per day, by how they ended" />}</Loaded>
    </Card>
  );
}

/** WF-02.06 */
export function ProvidersView({ w }: Props) {
  const q = useQ(w, ["M11"]);
  const cov = useCellQuery(["verify-analytics", "coverage"], (api) => api.verifyAnalytics.coverage());
  return (
    <div className="space-y-5">
      <Loaded q={q}>
        {(r) => {
          const g = pick(r, "M11");
          return (
            <>
              <Freshness quality={r.quality} sources={[]} scope={r.scope} />
              <Tiles>{g ? <Tile g={g} dataLabel={r.scope.data_label} /> : null}</Tiles>
              <Section title="Measured service quality">
                <Figures caption="Technical error rate by provider" rows={(g?.providers as VA.Row[]) ?? []} labelKey="provider" labelTitle="Provider" countKey="denominator" />
                <p className="mt-2 text-xs text-ink-muted">Zoiko's own measurements, not vendor claims. Providers serve different methods and markets, so these rows are not a ranking.</p>
              </Section>
            </>
          );
        }}
      </Loaded>
      <Section title="Configured coverage">
        <QueryView query={cov}>
          {(c) => (
            <table className="block w-full overflow-x-auto text-sm sm:table">
              <caption className="sr-only">Markets and their routes</caption>
              <thead><tr className="text-left text-ink-muted"><th scope="col">Market</th><th scope="col">Routes</th><th scope="col">Face comparison</th><th scope="col">Review SLA</th></tr></thead>
              <tbody>
                {c.markets.map((m) => (
                  <tr key={m.market} className="border-t border-border">
                    <th scope="row" className="py-1.5 text-left font-normal">{m.market}</th>
                    <td>{m.routes.map((x) => x.route).join(", ")}</td>
                    <td>{m.face_comparison_authorized ? "Authorized" : "Not authorized"}</td>
                    <td>{m.review_sla_hours ? `${m.review_sla_hours} h` : "Not set"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </QueryView>
        <p className="mt-2 text-xs text-ink-muted">A market without a published policy is absent, never shown as available. Routing changes are made by Zoiko operators, not here.</p>
      </Section>
    </div>
  );
}

/** WF-02.08 */
export function DeliveryView({ w }: Props) {
  const q = useQ(w, ["M12"]);
  const ops = useCellQuery(["verify-analytics", "operations"], (api) => api.verifyAnalytics.operations(7));
  return (
    <div className="space-y-5">
      <Loaded q={q}>
        {(r) => {
          const g = pick(r, "M12");
          return g ? (
            <Tiles>
              <Tile g={g} dataLabel={r.scope.data_label} hint="Delivered means the recipient answered 2xx; queued or attempted is not delivered." />
              <Tile g={{ ...g, metric_id: "M12d", name: "Delivery delay", unit: "ms", value: (g.delay_p50_ms as number | null) ?? null, p95: (g.delay_p95_ms as number | null) ?? null }} />
              <div className="rounded-xl border border-border border-t-4 border-t-brand-500 bg-surface p-4 shadow-sm">
                <p className="text-sm font-medium text-ink-muted">Dead-lettered</p>
                <p className="mt-1 text-2xl font-semibold tabular text-ink">{g.dead_lettered === null ? "Withheld" : String(g.dead_lettered ?? 0)}</p>
                <p className="mt-1 text-xs text-ink-muted">Deliveries that failed every retry and were set aside.</p>
              </div>
            </Tiles>
          ) : null;
        }}
      </Loaded>
      <Loaded q={ops}>
        {(o) => <Tiles><Tile g={o.availability} hint={`Last ${o.availability.window_days} days; client errors (4xx) are not counted against availability.`} /></Tiles>}
      </Loaded>
      <p className="text-xs text-ink-muted">Endpoints, the delivery log and replay are in <Link className="underline" href="/admin/developers">Developers</Link>.</p>
    </div>
  );
}

/** WF-02.10 */
export function ReportsView({ w }: Props) {
  const [purpose, setPurpose] = useState("");
  const [created, setCreated] = useState<VA.ExportCreated | null>(null);
  const list = useCellQuery(["verify-analytics", "exports"], (api) => api.verifyAnalytics.exports());
  const freeze = useCellMutation(
    async (api, fmt: "csv" | "json") => {
      const snap = await api.verifyAnalytics.query({ ...windowParams(w), metric_ids: SESSION, snapshot: true });
      return api.verifyAnalytics.createExport({ snapshot_id: snap.snapshot_id ?? "", format: fmt, purpose });
    },
    { invalidate: [["verify-analytics", "exports"]], onSuccess: (r) => setCreated(r) },
  );
  const revoke = useCellMutation((api, id: string) => api.verifyAnalytics.revokeExport(id), { invalidate: [["verify-analytics", "exports"]], success: "Export revoked" });
  const claim = useCellMutation((api, id: string) => api.verifyAnalytics.issueToken(id), {});
  const [downloadFailed, setDownloadFailed] = useState(false);
  async function fetchScheduled(x: VA.ExportJob) {
    const t = await claim.mutateAsync(x.export_id);
    await download({ export_id: x.export_id, download_token: t.download_token, format: x.format, status: "READY", expires_at: x.expires_at });
  }
  async function download(c: VA.ExportCreated) {
    const res = await fetch(`/api/bff/v1/verify-analytics/exports/${encodeURIComponent(c.export_id)}/download`, { headers: { "X-Download-Token": c.download_token } });
    if (!res.ok) {
      setDownloadFailed(true);
      return;
    }
    setDownloadFailed(false);
    const url = URL.createObjectURL(await res.blob());
    const a = document.createElement("a");
    a.href = url;
    a.download = `command-center-${c.export_id.slice(0, 8)}.${c.format}`;
    a.click();
    URL.revokeObjectURL(url);
    setCreated(null);
    void list.refetch();
  }
  return (
    <div className="space-y-5">
      <Section title="Export the current figures">
        <p className="mb-3 text-sm text-ink-muted">The figures are frozen with their definition versions and watermark, so the file always matches what was shown. Withheld groups stay withheld. A file can be downloaded once, within 24 hours.</p>
        <TextField label="Purpose" value={purpose} onChange={setPurpose} description="Why this export is needed; it is recorded." />
        <div className="mt-3 flex gap-2">
          <Button isDisabled={purpose.trim().length < 3 || freeze.isPending} onPress={() => freeze.mutate("csv")}>Create CSV</Button>
          <Button variant="secondary" isDisabled={purpose.trim().length < 3 || freeze.isPending} onPress={() => freeze.mutate("json")}>Create JSON</Button>
        </div>
        {freeze.isError ? <Withheld error={freeze.error} /> : null}
        {downloadFailed ? <Banner tone="warn" title="The file could not be downloaded">The link works once and may already have been used or expired. Create the export again.</Banner> : null}
        {created ? (
          <Banner tone="ok" title="Export ready">
            <Button onPress={() => void download(created)}>Download now</Button> The link works once and expires {new Date(created.expires_at).toLocaleString()}.
          </Banner>
        ) : null}
      </Section>
      <Schedules w={w} />
      <Section title="My exports">
        <Loaded q={list}>
          {(l) => (
            <table className="block w-full overflow-x-auto text-sm sm:table">
              <caption className="sr-only">Exports I created</caption>
              <thead><tr className="text-left text-ink-muted"><th scope="col">Created</th><th scope="col">Purpose</th><th scope="col">Status</th><th scope="col"><span className="sr-only">Action</span></th></tr></thead>
              <tbody>
                {l.items.map((x) => (
                  <tr key={x.export_id} className="border-t border-border">
                    <td className="py-1.5">{new Date(x.created_at).toLocaleString()}</td>
                    <td>{x.purpose}{x.scheduled ? " (scheduled)" : ""}</td>
                    <td>{x.status.toLowerCase()}</td>
                    <td className="flex gap-2">
                      {x.status === "READY" && x.scheduled && !x.token_issued ? <Button size="sm" onPress={() => void fetchScheduled(x)}>Download</Button> : null}
                      {x.status === "READY" ? <Button size="sm" variant="secondary" onPress={() => revoke.mutate(x.export_id)}>Revoke</Button> : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Loaded>
      </Section>
    </div>
  );
}

const INTERVALS = ["DAILY", "WEEKLY", "MONTHLY"] as const;

/** WF-02.10 item 03: recurring reports to members of this organization only, left in the console; never emailed to an address. */
function Schedules({ w }: Props) {
  const list = useCellQuery(["verify-analytics", "schedules"], (api) => api.verifyAnalytics.schedules());
  const [f, setF] = useState({
    purpose: "", interval: "WEEKLY" as VA.Schedule["interval"], sensitivity: "INTERNAL" as VA.Schedule["sensitivity"], format: "csv" as "csv" | "json",
    recipients: "", until: "",
  });
  const ids = f.recipients.split(/[\s,]+/).filter(Boolean);
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: w.tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  const problem = scheduleProblem(f, today);
  const [tried, setTried] = useState(false);
  const create = useCellMutation((api, b: VA.ScheduleIn) => api.verifyAnalytics.createSchedule(b), { invalidate: [["verify-analytics", "schedules"]], success: "Schedule created" });
  const stop = useCellMutation((api, id: string) => api.verifyAnalytics.stopSchedule(id), { invalidate: [["verify-analytics", "schedules"]], success: "Schedule stopped" });
  const field = "mt-1 block w-full rounded border border-border px-2 py-1";
  return (
    <Section title="Scheduled reports">
      <p className="mb-3 text-sm text-ink-muted">
        Each run freezes the last whole period&apos;s figures and leaves a one-time download in My exports for every recipient who still has export access. Recipients are members of this organization; reports are never emailed.
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField label="Report purpose" value={f.purpose} onChange={(v) => setF({ ...f, purpose: v })} description="Why this report is needed; it is recorded." />
        <label className="text-sm">
          Interval
          <select className={field} value={f.interval} onChange={(e) => setF({ ...f, interval: e.target.value as VA.Schedule["interval"] })}>
            {INTERVALS.map((i) => <option key={i} value={i}>{i.toLowerCase()}</option>)}
          </select>
        </label>
        <label className="text-sm">
          Sensitivity
          <select className={field} value={f.sensitivity} onChange={(e) => setF({ ...f, sensitivity: e.target.value as VA.Schedule["sensitivity"] })}>
            <option value="INTERNAL">internal</option>
            <option value="CONFIDENTIAL">confidential</option>
          </select>
        </label>
        <label className="text-sm">
          File format
          <select className={field} value={f.format} onChange={(e) => setF({ ...f, format: e.target.value as "csv" | "json" })}>
            <option value="csv">CSV</option>
            <option value="json">JSON</option>
          </select>
        </label>
        <TextField label="Recipients" value={f.recipients} onChange={(v) => setF({ ...f, recipients: v })} description="Member principal ids, separated by commas (up to 20). Each needs export access." />
        <TextField label="Ends on" type="date" value={f.until} onChange={(v) => setF({ ...f, until: v })} description="Required; after today and at most a year from today." errorMessage={tried && problem && f.until ? problem : undefined} />
      </div>
      <p className="mt-2 text-xs text-ink-muted">Uses the window&apos;s timezone ({w.tz}){w.market ? ` and market ${w.market}` : ""}.</p>
      <div className="mt-3">
        <Button
          pending={create.isPending}
          onPress={() => (problem ? setTried(true) : create.mutate({ purpose: f.purpose.trim(), interval: f.interval, sensitivity: f.sensitivity, format: f.format, tz: w.tz,
            market: w.market || undefined, recipient_principal_ids: ids, expires_at: new Date(`${f.until}T23:59:59`).toISOString() }))}
        >
          Create schedule
        </Button>
      </div>
      {tried && problem ? <p role="alert" className="mt-2 text-sm text-danger-fg">{problem}</p> : null}
      {create.isError ? (denied(create.error) ? <Withheld error={create.error} /> : <div className="mt-2"><ApiErrorView error={create.error} title="The schedule was not created" /></div>) : null}
      <Loaded q={list}>
        {(l) => (
          <table className="mt-3 w-full text-sm">
            <caption className="sr-only">Scheduled reports I own or receive</caption>
            <thead>
              <tr className="text-left text-ink-muted">
                <th scope="col">Purpose</th><th scope="col">Every</th><th scope="col">Sensitivity</th><th scope="col">Recipients</th><th scope="col">Next run</th><th scope="col">Status</th>
                <th scope="col"><span className="sr-only">Action</span></th>
              </tr>
            </thead>
            <tbody>
              {l.items.map((x) => (
                <tr key={x.schedule_id} className="border-t border-border">
                  <td className="py-1.5">{x.purpose}</td>
                  <td>{x.interval.toLowerCase()}</td>
                  <td>{x.sensitivity.toLowerCase()}</td>
                  <td>{x.recipients.length}</td>
                  <td>{x.status === "ACTIVE" ? new Date(x.next_run_at).toLocaleString() : "-"}</td>
                  <td>{x.status.toLowerCase()} · ends {new Date(x.expires_at).toLocaleDateString()}</td>
                  <td>{x.status === "ACTIVE" ? <Button size="sm" variant="secondary" onPress={() => stop.mutate(x.schedule_id)}>Stop</Button> : null}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Loaded>
    </Section>
  );
}

export function useFailures(w: WindowState) {
  return useCellQuery(["verify-analytics", "failures", w], (api) => api.verifyAnalytics.failures(windowParams(w)));
}

/** The dark summary banner for "Why they fail". It shares the failures request and draws nothing while that loads or if it is refused. */
export function FailuresHero({ w }: Props) {
  const f = useFailures(w).data;
  if (!f) return null;
  const s = failureSummary(f);
  const stats: HeroStat[] = [];
  if (f.sessions.decided !== null) stats.push({ key: "decided", value: countText(f.sessions.decided), label: "Decided", icon: Check, tone: "ok" });
  if (f.sessions.unfinished !== null) stats.push({ key: "unfinished", value: countText(f.sessions.unfinished), label: "Not finished", icon: TriangleAlert, tone: "warn" });
  if (f.sessions.total !== null) stats.push({ key: "started", value: countText(f.sessions.total), label: "Started", icon: Info, tone: "brand" });
  return <HeroBanner title={s.title} body={s.body} stats={stats} />;
}

/** Where the figures come from and how fresh they are, for "Why they fail". */
export function FailuresNotice({ w }: Props) {
  const f = useFailures(w).data;
  return f ? <Freshness quality={f.quality} sources={f.sources} /> : null;
}

/** Why verifications fail: what stopped people, who can fix it, and where the unfinished ones are. Counts only; the applicant's own details are never read. */
export function FailuresView({ w }: Props) {
  const q = useFailures(w);
  return (
    <Loaded q={q}>
      {(f) => {
        const now = new Date();
        const split = splitRefusals(f.refusals);
        const total = f.sessions.total;
        const refused = f.refusals.some((r) => r.suppressed) ? null : f.refusals.reduce((n, r) => n + (r.count ?? 0), 0);
        const shares = stageShares(f.stages, f.sessions.unfinished);
        const maxStage = Math.max(1, ...f.stages.map((s) => (s.suppressed ? 0 : (s.count ?? 0))));
        const shownSessions = f.unfinished_sessions.length;
        return (
          <div className="space-y-5">
            <Card title="What this window shows" icon={TriangleAlert}>
              <p className="text-sm text-ink-muted">{failureHeadline(f)}</p>
              {total ? (
                <>
                  <div className="mt-4 flex h-3 overflow-hidden rounded-full bg-border" aria-hidden="true">
                    <div className="bg-ok-solid" style={{ width: `${((f.sessions.decided ?? 0) / total) * 100}%` }} />
                    <div className="bg-border-strong" style={{ width: `${((f.sessions.unfinished ?? 0) / total) * 100}%` }} />
                  </div>
                  <ul className="mt-3 flex flex-wrap items-center gap-5 text-sm text-ink">
                    <li className="flex items-center gap-2"><span aria-hidden className="size-2.5 rounded-sm bg-ok-solid" />Decided {countText(f.sessions.decided)}</li>
                    <li className="flex items-center gap-2"><span aria-hidden className="size-2.5 rounded-sm bg-border-strong" />Not finished {countText(f.sessions.unfinished)}</li>
                  </ul>
                </>
              ) : null}
            </Card>

            <Tiles>
              <FigureTile icon={Layers} label="Sessions started" value={total} tone="brand" />
              <FigureTile
                icon={CircleCheck}
                label="Decided"
                value={f.sessions.decided}
                tone="ok"
                sub={f.outcomes.map((o) => `${o.outcome.replaceAll("_", " ").toLowerCase().replace(/^\w/, (c) => c.toUpperCase())}: ${countText(o.count, o.suppressed).toLowerCase()}`).join(" · ") || "No decision yet"}
              />
              <FigureTile icon={Hourglass} label="Not finished" value={f.sessions.unfinished} tone="neutral" sub="Still open or abandoned" />
              <FigureTile icon={TriangleAlert} label="Refusals and errors" value={refused} tone="warn" sub="Waiting for a decision is not counted" />
            </Tiles>

            <FixFirst rows={[...split.applicant, ...split.integration]} />

            <Card title="Sessions per day" description="Sessions started per day, by how they ended" icon={Search}>
              <DailyChart days={f.daily} range={w} caption="Sessions started per day, by how they ended" summary={false} />
            </Card>

            <div className="grid gap-5 lg:grid-cols-2 [&>*]:min-w-0">
              <Card title="Where unfinished sessions stopped" description={f.sessions.unfinished === null ? "Step reached" : `Step reached · ${countText(f.sessions.unfinished)} sessions`} icon={GitBranch}>
                {f.stages.length ? (
                  <table className="w-full text-sm">
                    <caption className="sr-only">Unfinished sessions by step</caption>
                    <thead className="sr-only"><tr><th scope="col">Step reached</th><th scope="col">Sessions</th><th scope="col">Share</th></tr></thead>
                    <tbody>
                      {f.stages.map((s, i) => (
                        <tr key={s.status} className="border-t border-border first:border-t-0">
                          <th scope="row" className="w-2/5 py-3 pr-3 text-left align-middle font-medium text-ink">
                            {s.label}
                            <span className="block text-xs font-normal text-ink-muted">{s.suppressed || s.count === null ? "Withheld" : `${countText(s.count)} session${s.count === 1 ? "" : "s"}`}</span>
                          </th>
                          <td className="py-3 pr-3 align-middle" aria-hidden="true">
                            {s.suppressed || s.count === null ? null : (
                              <div className="h-5 rounded-md bg-sunken">
                                <div className="flex h-5 min-w-6 items-center justify-center rounded-md bg-brand-600 text-xs font-semibold text-on-brand" style={{ width: `${Math.max(8, (s.count / maxStage) * 100)}%` }}>{s.count}</div>
                              </div>
                            )}
                          </td>
                          <td className="w-14 py-3 text-right align-middle font-semibold tabular text-ink">{shares[i] === null ? <Count n={null} /> : `${shares[i]}%`}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <p className="text-sm text-ink-muted">No unfinished sessions in this window.</p>
                )}
              </Card>
              <Card title="Why decisions went the way they did" description="Reason, result and count" icon={ClipboardCheck}>
                {f.decision_reasons.length ? (
                  <table className="w-full text-sm">
                    <caption className="sr-only">Decision reasons</caption>
                    <thead className="sr-only"><tr><th scope="col">Reason</th><th scope="col">Result</th><th scope="col">Count</th></tr></thead>
                    <tbody>
                      {f.decision_reasons.map((r) => {
                        const good = /^verified$/i.test(r.outcome);
                        return (
                          <tr key={`${r.outcome}-${r.code}`} className="border-t border-border first:border-t-0">
                            <td className="w-12 py-3 pr-3 align-middle">
                              <span aria-hidden className={`flex size-8 items-center justify-center rounded-full ${good ? "bg-ok-solid text-white" : "bg-warn-bg text-warn-fg"}`}>
                                {good ? <Check className="size-4" /> : <TriangleAlert className="size-4" />}
                              </span>
                            </td>
                            <th scope="row" className="py-3 pr-3 text-left align-middle font-medium text-ink">
                              {r.label}
                              <span className="block text-xs font-normal text-ink-muted">{rowLabel({ outcome: r.outcome }, "outcome")}</span>
                            </th>
                            <td className="py-3 text-right align-middle font-semibold text-ink"><Count n={r.count} suppressed={r.suppressed} /></td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                ) : (
                  <p className="text-sm text-ink-muted">No decisions in this window.</p>
                )}
              </Card>
            </div>

            <RefusalTable title="People could not finish" icon={Users} tone="brand" intro="The person was stopped by something on their side: a photograph or the details they typed." rows={split.applicant} now={now} />
            <RefusalTable title="Setup problems" icon={Settings2} tone="warn" intro="Your integration asked for something it is not set up to do. These are fixed once, by your developers." rows={split.integration} now={now} />

            <Card title="Risk levels" description="Decisions by level" icon={ShieldCheck}>
              {f.risk.length ? (
                <table className="w-full text-sm">
                  <caption className="sr-only">Decisions by risk level</caption>
                  <thead className="sr-only"><tr><th scope="col">Level</th><th scope="col">Decisions</th></tr></thead>
                  <tbody>
                    {f.risk.map((r) => (
                      <tr key={r.level} className="border-t border-border first:border-t-0">
                        <th scope="row" className="py-3.5 text-left font-medium text-ink">{riskLevel(r.level).label}</th>
                        <td className="py-3.5 text-right font-semibold text-ink"><Count n={r.count} suppressed={r.suppressed} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <p className="text-sm text-ink-muted">No risk summaries yet. They are made for each decision from now on.</p>
              )}
              {f.risk_reasons.length ? (
                <ul className="mt-3 space-y-2 border-t border-border pt-3 text-sm">
                  {f.risk_reasons.map((r) => (
                    <li key={r.code} className="flex items-center justify-between gap-3 font-medium text-ink"><span>{r.label}</span><Count n={r.count} suppressed={r.suppressed} /></li>
                  ))}
                </ul>
              ) : null}
              <p className="mt-4 text-sm text-ink-muted">Advice for reviewers: it never changes a result. Device, network and document authenticity are not checked.</p>
            </Card>

            <Card title="Photograph attempts" description="Result, reason, attempts and people" icon={Camera}>
              {f.attempts.length ? (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[34rem] text-sm">
                    <caption className="sr-only">Photograph attempts by result</caption>
                    <thead>
                      <tr className="bg-sunken text-left text-xs font-semibold uppercase tracking-wide text-ink-muted">
                        <th scope="col" className="rounded-l-lg px-4 py-2.5">Result</th>
                        <th scope="col" className="px-4 py-2.5">Reason</th>
                        <th scope="col" className="px-4 py-2.5 text-right">Attempts</th>
                        <th scope="col" className="rounded-r-lg px-4 py-2.5 text-right">People</th>
                      </tr>
                    </thead>
                    <tbody>
                      {f.attempts.map((a) => (
                        <tr key={`${a.result}-${a.code ?? ""}`} className="border-t border-border first:border-t-0">
                          <th scope="row" className="px-4 py-3.5 text-left font-semibold text-ink">{a.result_label}</th>
                          <td className="px-4 py-3.5 text-ink">{a.label ?? "-"}</td>
                          <td className="px-4 py-3.5 text-right"><Count n={a.count} suppressed={a.suppressed} /></td>
                          <td className="px-4 py-3.5 text-right"><Count n={a.sessions} suppressed={a.suppressed} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="text-sm text-ink-muted">No photograph attempts recorded in this window.</p>
              )}
            </Card>

            <Card title="Unfinished sessions" description="Most recent first · opaque session references; no name, document detail or photograph is read here" icon={ListChecks}>
              {shownSessions ? (
                <ul className="space-y-3 text-sm">
                  {f.unfinished_sessions.map((s) => (
                    <UnfinishedSession key={s.session_ref} s={s} now={now} />
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-ink-muted">{total === null ? "Withheld while the window holds fewer sessions than the minimum group." : "Every session in this window finished."}</p>
              )}
              <p className="mt-4 text-sm text-ink-muted">
                {shownSessions ? `Showing the ${shownSessions} most recent. ` : ""}Cases are opened in <Link className="underline" href="/admin/idv-cases">Verification cases</Link>.
              </p>
            </Card>
          </div>
        );
      }}
    </Loaded>
  );
}

/** The three problems that happened most often, ranked, so the first thing to fix is obvious. */
function FixFirst({ rows }: { rows: VA.FailureRow[] }) {
  const top = rows.filter((r) => !r.suppressed && (r.count ?? 0) > 0).sort((a, b) => (b.count ?? 0) - (a.count ?? 0)).slice(0, 3);
  if (!top.length) return null;
  const dot = ["bg-danger-solid", "bg-warn-solid", "bg-brand-500"];
  return (
    <Card title="Fix first" description="Ranked by how often each problem happened in this window." icon={CircleCheck}>
      <ol className="space-y-3">
        {top.map((r, i) => (
          <li key={r.code} className="flex items-start gap-4 rounded-2xl border border-border bg-surface p-4 shadow-sm">
            <span aria-hidden="true" className={`flex size-8 shrink-0 items-center justify-center rounded-full text-sm font-semibold text-white ${dot[i]}`}>{i + 1}</span>
            <span className="min-w-0 flex-1">
              <span className="block font-semibold text-ink">{r.what}</span>
              <span className="block text-sm text-ink-muted">{r.todo}</span>
            </span>
            <Pill tone="warn" icon={TriangleAlert}>{countText(r.count)} times</Pill>
          </li>
        ))}
      </ol>
    </Card>
  );
}

function RefusalTable({ title, intro, rows, now, icon, tone }: { title: string; intro: string; rows: VA.FailureRow[]; now: Date; icon: LucideIcon; tone: "brand" | "warn" }) {
  const edge = tone === "warn" ? "border-warn-solid" : "border-brand-500";
  return (
    <Card title={title} description={intro} icon={icon}>
      {rows.length ? (
        <ul className="grid gap-4 md:grid-cols-2">
          {rows.map((r) => (
            <li key={r.code} className={`flex flex-col gap-3 rounded-2xl border-2 bg-surface p-4 ${edge}`}>
              <div>
                <p className="font-semibold text-ink">{r.what}</p>
                <p className="mt-1 text-xs text-ink-muted"><Code>{r.code}</Code> · HTTP {r.status}</p>
              </div>
              <dl className="grid grid-cols-3 gap-2 rounded-xl bg-sunken p-3 text-sm">
                <div><dt className="text-xs font-semibold uppercase tracking-wide text-ink-muted">Times</dt><dd className="mt-1 font-semibold text-ink"><Count n={r.count} suppressed={r.suppressed} /></dd></div>
                <div><dt className="text-xs font-semibold uppercase tracking-wide text-ink-muted">Sessions</dt><dd className="mt-1 font-semibold text-ink"><Count n={r.sessions} suppressed={r.suppressed} /></dd></div>
                <div><dt className="text-xs font-semibold uppercase tracking-wide text-ink-muted">Last</dt><dd className="mt-1 font-semibold text-ink">{r.suppressed ? <Count n={null} /> : ago(r.last_at, now)}</dd></div>
              </dl>
              <div className="flex items-start gap-2 rounded-xl border-l-4 border-ok-solid bg-sunken/60 p-3 text-sm">
                <Check aria-hidden className="mt-0.5 size-4 shrink-0 text-ok-fg" />
                <p><span className="block text-xs font-semibold uppercase tracking-wide text-ink-muted">What to do</span>{r.todo}</p>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-ink-muted">None recorded in this window.</p>
      )}
    </Card>
  );
}

function UnfinishedSession({ s, now }: { s: VA.Failures["unfinished_sessions"][number]; now: Date }) {
  const [open, setOpen] = useState(false);
  const t = useCellQuery(["verify-analytics", "timeline", s.session_ref], (api) => api.verifyAnalytics.timeline(s.session_ref), { enabled: open });
  return (
    <li className="rounded-2xl border border-border bg-surface p-4 shadow-sm">
      <div className="flex flex-wrap items-center gap-2">
        <Code>{s.session_ref.slice(0, 16)}</Code>
        <Pill tone="info" icon={Info}>{s.stage}</Pill>
        {s.market ? <span className="text-ink-muted">{s.market}</span> : null}
        <span className="text-ink-muted">started {ago(s.started_at, now)}</span>
        {s.refusals ? <Pill tone="warn" icon={TriangleAlert}>{s.refusals} photo refusal{s.refusals === 1 ? "" : "s"}</Pill> : null}
        <Button variant="secondary" size="sm" className="sm:ml-auto" onClick={() => setOpen(!open)} aria-expanded={open}>{open ? "Hide details" : "Show photographs and steps"}</Button>
      </div>
      {s.why ? <p className="mt-2 text-ink-muted">Last problem: {s.why}</p> : null}
      {open ? (
        <div className="mt-3 space-y-3 rounded-xl bg-sunken p-3">
          <SessionPhotographs sessionId={s.session_ref} />
          <Loaded q={t}>
            {(d) =>
              d.timeline.length ? (
                <ol className="space-y-1 text-xs">
                  {d.timeline.map((e, i) => (
                    <li key={`${e.at}-${i}`}><span className="tabular text-ink-muted">{new Date(e.at).toLocaleString()}</span> · {e.event.replaceAll("_", " ").replace(/^verification (api )?(session )?/, "")}</li>
                  ))}
                </ol>
              ) : (
                <p className="text-xs text-ink-muted">No recorded steps for this session yet.</p>
              )
            }
          </Loaded>
        </div>
      ) : null}
    </li>
  );
}
