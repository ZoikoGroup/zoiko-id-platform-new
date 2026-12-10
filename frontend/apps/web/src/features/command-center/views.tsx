"use client";

import type { UseQueryResult } from "@tanstack/react-query";
import type { VerifyAnalytics as VA } from "@zoiko/api-client";
import { Badge, Banner, Button, Card, Code, TextField } from "@zoiko/ui";
import Link from "next/link";
import { useState } from "react";

import { QueryView, useCellMutation, useCellQuery } from "@/lib/cell";
import { SessionPhotographs } from "@/features/admin/developers/session-photographs";
import { riskLevel } from "@/features/admin/developers/results-logic";

import { ago, countText, failureHeadline, shown, splitRefusals, windowParams, type WindowState } from "./logic";
import { DailyChart } from "./charts";
import { denied, Figures, Freshness, Hero, Tile, Tiles, Withheld, type HeroTile } from "./parts";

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

/** The first and last headline figures, shown in the dark summary banner. */
function heroTiles(tiles: VA.Governed[]): HeroTile[] {
  return [tiles[0], tiles[3]].filter((g): g is VA.Governed => Boolean(g)).map((g) => ({ value: shown(g.value, g.unit, g.suppressed), label: g.name, tone: g.suppressed ? "neutral" : "warn" }));
}

function Loaded<T>({ q, children }: { q: UseQueryResult<T>; children: (d: T) => React.ReactNode }) {
  if (q.isError && denied(q.error)) return <Withheld error={q.error} />;
  return <QueryView query={q}>{children}</QueryView>;
}

/** WF-02.01 */
export function OverviewView({ w }: Props) {
  const q = useCellQuery(["verify-analytics", "overview", w], (api) => api.verifyAnalytics.overview(windowParams(w)));
  return (
    <Loaded q={q}>
      {(o) => (
        <div className="space-y-5">
          <Freshness quality={o.quality} sources={o.freshness} scope={o.scope} tiles={heroTiles(o.tiles)} />
          <Tiles>
            {o.tiles.map((g) => (
              <Tile key={g.metric_id} g={g} dataLabel={o.scope.data_label} />
            ))}
          </Tiles>
          <DailyPanel w={w} />
          <div className="grid gap-5 lg:grid-cols-2">
            <Section title="Where sessions stand now">
              <Figures caption="Sessions by current state" rows={o.decisions} labelKey="state" labelTitle="State" valueKey="count" unit="count" />
              <p className="mt-2 text-xs text-ink-muted">A review decision is never counted as approved, and the business's own account decision is not a Zoiko state.</p>
            </Section>
            <Section title="Review timeliness">
              <Tile g={o.review} dataLabel={o.scope.data_label} hint={`${String(o.review.open_reviews ?? 0)} open reviews`} />
            </Section>
          </div>
          <p className="text-xs text-ink-muted">
            Reference <Code>{o.query_fingerprint.slice(0, 16)}</Code>. Cases are opened in <Link className="underline" href="/admin/idv-cases">Verification cases</Link>.
          </p>
        </div>
      )}
    </Loaded>
  );
}

/** Sessions per day by how they ended: the first thing to look at, so it sits right under the headline figures. */
function DailyPanel({ w }: Props) {
  const q = useCellQuery(["verify-analytics", "failures", w], (api) => api.verifyAnalytics.failures(windowParams(w)));
  return (
    <Section title="Sessions per day">
      <Loaded q={q}>{(f) => <DailyChart days={f.daily} caption="Sessions started per day, by how they ended" />}</Loaded>
    </Section>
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
              <div className="rounded-lg border border-border p-4 text-sm">
                <p className="font-medium text-ink-muted">Dead-lettered</p>
                <p className="mt-1 text-2xl font-semibold tabular">{g.dead_lettered === null ? "Withheld" : String(g.dead_lettered ?? 0)}</p>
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
  async function fetchScheduled(x: VA.ExportJob) {
    const t = await claim.mutateAsync(x.export_id);
    await download({ export_id: x.export_id, download_token: t.download_token, format: x.format, status: "READY", expires_at: x.expires_at });
  }
  async function download(c: VA.ExportCreated) {
    const res = await fetch(`/api/bff/v1/verify-analytics/exports/${encodeURIComponent(c.export_id)}/download`, { headers: { "X-Download-Token": c.download_token } });
    if (!res.ok) return;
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
  const valid = f.purpose.trim().length >= 3 && ids.length > 0 && ids.length <= 20 && ids.every((i) => i.length === 36) && Boolean(f.until);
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
        <TextField label="Ends on" type="date" value={f.until} onChange={(v) => setF({ ...f, until: v })} description="Required; at most a year from today." />
      </div>
      <p className="mt-2 text-xs text-ink-muted">Uses the window&apos;s timezone ({w.tz}){w.market ? ` and market ${w.market}` : ""}.</p>
      <div className="mt-3">
        <Button
          isDisabled={!valid || create.isPending}
          onPress={() => create.mutate({ purpose: f.purpose.trim(), interval: f.interval, sensitivity: f.sensitivity, format: f.format, tz: w.tz,
            market: w.market || undefined, recipient_principal_ids: ids, expires_at: new Date(`${f.until}T23:59:59`).toISOString() })}
        >
          Create schedule
        </Button>
      </div>
      {create.isError ? <Withheld error={create.error} /> : null}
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

/** Why verifications fail: what stopped people, who can fix it, and where the unfinished ones are. Counts only; the applicant's own details are never read. */
export function FailuresView({ w }: Props) {
  const q = useCellQuery(["verify-analytics", "failures", w], (api) => api.verifyAnalytics.failures(windowParams(w)));
  return (
    <Loaded q={q}>
      {(f) => {
        const now = new Date();
        const split = splitRefusals(f.refusals);
        return (
          <div className="space-y-5">
            <Hero
              title={f.sessions.total === null ? "Too few sessions to show without identifying anyone." : `${countText(f.sessions.unfinished)} of ${countText(f.sessions.total)} sessions did not finish.`}
              text="Start with the three problems that happened most often, then work down the list."
              tiles={[
                { value: countText(f.sessions.decided), label: "Decided", tone: "ok" },
                { value: countText(f.sessions.unfinished), label: "Not finished", tone: "warn" },
                { value: countText(f.sessions.total), label: "Started", tone: "info" },
              ]}
            />
            <Freshness quality={f.quality} sources={f.sources} hero={false} />
            <Banner tone={f.sessions.total === null ? "info" : (f.sessions.unfinished ?? 0) > 0 ? "warn" : "ok"} title="What this window shows">
              {failureHeadline(f)}
              {f.sessions.total ? (
                <div className="mt-3" aria-hidden="true">
                  <div className="flex h-3 overflow-hidden rounded-full bg-border">
                    <div className="bg-ok-solid" style={{ width: `${((f.sessions.decided ?? 0) / f.sessions.total) * 100}%` }} />
                    <div className="bg-border-strong" style={{ width: `${((f.sessions.unfinished ?? 0) / f.sessions.total) * 100}%` }} />
                  </div>
                </div>
              ) : null}
            </Banner>
            <Tiles>
              <div className="rounded-xl border border-border border-t-4 border-t-brand-500 bg-surface p-4 shadow-sm">
                <p className="text-sm font-medium text-ink-muted">Sessions started</p>
                <p className="mt-1 text-2xl font-semibold tabular text-ink">{countText(f.sessions.total)}</p>
              </div>
              <div className="rounded-xl border border-border border-t-4 border-t-ok-solid bg-surface p-4 shadow-sm">
                <p className="text-sm font-medium text-ink-muted">Decided</p>
                <p className="mt-1 text-2xl font-semibold tabular text-ink">{countText(f.sessions.decided)}</p>
                <p className="mt-1 text-xs text-ink-muted">{f.outcomes.map((o) => `${o.outcome.replaceAll("_", " ")}: ${countText(o.count, o.suppressed)}`).join(" · ") || "No decision yet"}</p>
              </div>
              <div className="rounded-xl border border-border border-t-4 border-t-border-strong bg-surface p-4 shadow-sm">
                <p className="text-sm font-medium text-ink-muted">Not finished</p>
                <p className="mt-1 text-2xl font-semibold tabular text-ink">{countText(f.sessions.unfinished)}</p>
                <p className="mt-1 text-xs text-ink-muted">Still open or abandoned</p>
              </div>
              <div className="rounded-xl border border-border border-t-4 border-t-warn-fg bg-surface p-4 shadow-sm">
                <p className="text-sm font-medium text-ink-muted">Refusals and errors</p>
                <p className="mt-1 text-2xl font-semibold tabular text-ink">{countText(f.refusals.some((r) => r.suppressed) ? null : f.refusals.reduce((n, r) => n + (r.count ?? 0), 0))}</p>
                <p className="mt-1 text-xs text-ink-muted">Waiting for a decision is not counted</p>
              </div>
            </Tiles>
            <FixFirst rows={[...split.applicant, ...split.integration]} />
            <Section title="Sessions per day">
              <DailyChart days={f.daily} caption="Sessions started per day, by how they ended" />
            </Section>
            <Section title="Risk levels">
              {f.risk.length ? (
                <table className="block w-full overflow-x-auto text-sm sm:table">
                  <caption className="sr-only">Decisions by risk level</caption>
                  <thead><tr className="text-left text-ink-muted"><th scope="col" className="py-1 font-medium">Level</th><th scope="col" className="py-1 text-right font-medium">Decisions</th></tr></thead>
                  <tbody>
                    {f.risk.map((r) => (
                      <tr key={r.level} className="border-t border-border"><th scope="row" className="py-1.5 text-left font-normal"><Badge tone={riskLevel(r.level).tone}>{riskLevel(r.level).label}</Badge></th><td className="py-1.5 text-right tabular">{countText(r.count, r.suppressed)}</td></tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <p className="text-sm text-ink-muted">No risk summaries yet. They are made for each decision from now on.</p>
              )}
              {f.risk_reasons.length ? (
                <ul className="mt-3 space-y-1 text-sm">
                  {f.risk_reasons.map((r) => (
                    <li key={r.code} className="flex justify-between gap-3"><span>{r.label}</span><span className="tabular text-ink-muted">{countText(r.count, r.suppressed)}</span></li>
                  ))}
                </ul>
              ) : null}
              <p className="mt-3 text-xs text-ink-muted">Advice for reviewers: it never changes a result. Device, network and document authenticity are not checked.</p>
            </Section>
            <Section title="Photograph attempts">
              {f.attempts.length ? (
                <table className="block w-full overflow-x-auto text-sm sm:table">
                  <caption className="sr-only">Photograph attempts by result</caption>
                  <thead><tr className="text-left text-ink-muted"><th scope="col" className="py-1 font-medium">Result</th><th scope="col" className="py-1 font-medium">Reason</th><th scope="col" className="py-1 text-right font-medium">Attempts</th><th scope="col" className="py-1 text-right font-medium">People</th></tr></thead>
                  <tbody>
                    {f.attempts.map((a) => (
                      <tr key={`${a.result}-${a.code ?? ""}`} className="border-t border-border">
                        <th scope="row" className="py-1.5 text-left font-normal">{a.result_label}</th>
                        <td className="py-1.5">{a.label ?? "-"}</td>
                        <td className="py-1.5 text-right tabular">{countText(a.count, a.suppressed)}</td>
                        <td className="py-1.5 text-right tabular">{countText(a.sessions, a.suppressed)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <p className="text-sm text-ink-muted">No photograph attempts recorded in this window.</p>
              )}
            </Section>

            <RefusalTable title="People could not finish" intro="The person was stopped by something on their side: a photograph or the details they typed." rows={split.applicant} now={now} />
            <RefusalTable title="Setup problems" intro="Your integration asked for something it is not set up to do. These are fixed once, by your developers." rows={split.integration} now={now} />
            <div className="grid gap-5 lg:grid-cols-2 [&>*]:min-w-0">
              <Section title="Where unfinished sessions stopped">
                {f.stages.length ? (
                  <table className="block w-full overflow-x-auto text-sm sm:table">
                    <caption className="sr-only">Unfinished sessions by step</caption>
                    <thead><tr className="text-left text-ink-muted"><th scope="col" className="py-1 font-medium">Step reached</th><th scope="col" className="py-1 text-right font-medium">Sessions</th></tr></thead>
                    <tbody>
                      {f.stages.map((s) => (
                        <tr key={s.status} className="border-t border-border"><th scope="row" className="py-1.5 text-left font-normal">{s.label}</th><td className="py-1.5 text-right tabular">{countText(s.count, s.suppressed)}</td></tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <p className="text-sm text-ink-muted">No unfinished sessions in this window.</p>
                )}
              </Section>
              <Section title="Why decisions went the way they did">
                {f.decision_reasons.length ? (
                  <table className="block w-full overflow-x-auto text-sm sm:table">
                    <caption className="sr-only">Decision reasons</caption>
                    <thead><tr className="text-left text-ink-muted"><th scope="col" className="py-1 font-medium">Reason</th><th scope="col" className="py-1 font-medium">Result</th><th scope="col" className="py-1 text-right font-medium">Count</th></tr></thead>
                    <tbody>
                      {f.decision_reasons.map((r) => (
                        <tr key={`${r.outcome}-${r.code}`} className="border-t border-border">
                          <th scope="row" className="py-1.5 text-left font-normal">{r.label}</th>
                          <td className="py-1.5">{r.outcome.replaceAll("_", " ")}</td>
                          <td className="py-1.5 text-right tabular">{countText(r.count, r.suppressed)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <p className="text-sm text-ink-muted">No decisions in this window.</p>
                )}
              </Section>
            </div>
            <Section title="Unfinished sessions">
              {f.unfinished_sessions.length ? (
                <ul className="space-y-3 text-sm">
                  {f.unfinished_sessions.map((s) => (
                    <UnfinishedSession key={s.session_ref} s={s} now={now} />
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-ink-muted">{f.sessions.total === null ? "Withheld while the window holds fewer sessions than the minimum group." : "Every session in this window finished."}</p>
              )}
              <p className="mt-3 text-xs text-ink-muted">Session references are opaque ids. No name, document detail or photograph is read here; cases are opened in <Link className="underline" href="/admin/idv-cases">Verification cases</Link>.</p>
            </Section>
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
  const dot = ["bg-danger-solid", "bg-warn-fg", "bg-brand-500"];
  return (
    <Section title="Fix first">
      <p className="mb-3 text-sm text-ink-muted">Ranked by how often each problem happened in this window.</p>
      <ol className="space-y-3">
        {top.map((r, i) => (
          <li key={r.code} className="flex items-start gap-3 rounded-xl border border-border bg-surface p-3 shadow-sm">
            <span aria-hidden="true" className={`mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full text-sm font-semibold text-white ${dot[i]}`}>{i + 1}</span>
            <span className="min-w-0 flex-1">
              <span className="block font-medium text-ink">{r.what}</span>
              <span className="block text-sm text-ink-muted">{r.todo}</span>
            </span>
            <Badge tone="warn" size="xs">{countText(r.count)} times</Badge>
          </li>
        ))}
      </ol>
    </Section>
  );
}

function RefusalTable({ title, intro, rows, now }: { title: string; intro: string; rows: VA.FailureRow[]; now: Date }) {
  return (
    <Section title={title}>
      <p className="mb-3 text-sm text-ink-muted">{intro}</p>
      {rows.length ? (
        <ul className="grid gap-4 md:grid-cols-2">
          {rows.map((r) => (
            <li key={r.code} className="flex flex-col gap-3 rounded-xl border border-border border-l-4 border-l-brand-500 bg-surface p-4 shadow-sm">
              <div>
                <p className="font-medium text-ink">{r.what}</p>
                <p className="mt-0.5 text-xs text-ink-muted"><Code>{r.code}</Code> · HTTP {r.status}</p>
              </div>
              <dl className="grid grid-cols-3 gap-2 rounded-lg bg-sunken p-3 text-sm">
                <div><dt className="text-xs text-ink-muted">Times</dt><dd className="tabular">{countText(r.count, r.suppressed)}</dd></div>
                <div><dt className="text-xs text-ink-muted">Sessions</dt><dd className="tabular">{countText(r.sessions, r.suppressed)}</dd></div>
                <div><dt className="text-xs text-ink-muted">Last</dt><dd className="text-ink-muted">{r.suppressed ? "Withheld" : ago(r.last_at, now)}</dd></div>
              </dl>
              <p className="rounded-lg border-l-2 border-ok-solid pl-3 text-sm"><span className="block text-xs font-medium text-ink-muted">What to do</span>{r.todo}</p>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-ink-muted">None recorded in this window.</p>
      )}
    </Section>
  );
}

function UnfinishedSession({ s, now }: { s: VA.Failures["unfinished_sessions"][number]; now: Date }) {
  const [open, setOpen] = useState(false);
  const t = useCellQuery(["verify-analytics", "timeline", s.session_ref], (api) => api.verifyAnalytics.timeline(s.session_ref), { enabled: open });
  return (
    <li className="rounded-xl border border-border bg-surface p-3 shadow-sm sm:p-4">
      <div className="flex flex-wrap items-center gap-2">
        <Code>{s.session_ref.slice(0, 16)}</Code>
        <Badge tone="warn" size="xs">{s.stage}</Badge>
        {s.market ? <span className="text-ink-muted">{s.market}</span> : null}
        <span className="text-ink-muted">started {ago(s.started_at, now)}</span>
        {s.refusals ? <Badge tone="danger" size="xs">{s.refusals} photo refusal{s.refusals === 1 ? "" : "s"}</Badge> : null}
        <Button variant="ghost" size="sm" className="sm:ml-auto" onClick={() => setOpen(!open)} aria-expanded={open}>{open ? "Hide details" : "Show photographs and steps"}</Button>
      </div>
      {s.why ? <p className="mt-1 text-ink-muted">Last problem: {s.why}</p> : null}
      {open ? (
        <div className="mt-2 space-y-3 rounded-md bg-sunken p-3">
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
