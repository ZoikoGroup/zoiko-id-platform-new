"use client";

import type { FraudBlockEntry, FraudGraph, FraudQuery } from "@zoiko/api-client";
import { Badge, Banner, Button, Card, DataTable, Select, TextField } from "@zoiko/ui";
import { useState } from "react";

import { QueryView, useCellMutation, useCellQuery } from "@/lib/cell";

import {
  BLOCK_REASONS, BLOCK_STATE, blockButtons, buildQueryParams, EDGE_TYPES, expiryFromDays, layoutGraph, parseTargets, PROPOSAL_TYPES, QUERY_STATE, queryButtons, RISKS, shareText, SOURCE_STATE, STRENGTHS,
} from "./fraud-more-logic";

const KEY = ["admin", "developers", "verify-api", "fraud"];
const err = (e: unknown) => String((e as Error)?.message ?? e);
const Fail = ({ e }: { e: unknown }) => (e ? <Banner tone="danger" title="Not done">{err(e)}</Banner> : null);
const opts = (xs: string[], any = "Any") => [{ id: "", label: any }, ...xs.map((x) => ({ id: x, label: x.replaceAll("_", " ").toLowerCase() }))];

/** Propose an action on a lead. A proposal changes nothing; a second person approves it. */
export function ProposeAction() {
  const [lead, setLead] = useState("");
  const [type, setType] = useState("enhanced_review");
  const [targets, setTargets] = useState("");
  const [basis, setBasis] = useState("");
  const [impact, setImpact] = useState("");
  const [days, setDays] = useState("7");
  const parsed = parseTargets(targets);
  const n = Number(days);
  const ok = lead.trim() && basis.trim() && impact.trim() && !parsed.problem && Number.isInteger(n) && n >= 1 && n <= 90;
  const propose = useCellMutation<void, unknown>(
    (api) => api.verifyApi.fraudPropose({ lead_id: lead.trim(), proposal_type: type, target_ids: parsed.ids, basis_ref: basis.trim(), impact_assessment_ref: impact.trim(), expires_at: expiryFromDays(n) }, `prop-${lead.trim()}-${Date.now()}`),
    { invalidate: [KEY as never], success: "Proposed: a second person must approve it", onSuccess: () => { setTargets(""); setBasis(""); setImpact(""); } },
  );
  return (
    <Card title="Propose an action" description="This changes nothing by itself. It writes a signed proposal that a different person approves; your own people and systems then act on it.">
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField label="Lead" value={lead} onChange={setLead} />
        <Select label="Proposal" options={PROPOSAL_TYPES} value={type} onChange={setType} />
        <TextField label="Sessions it names (comma or line separated, up to 60)" multiline rows={2} value={targets} onChange={setTargets} />
        <div className="space-y-3">
          <TextField label="Basis (a reference to your reasoning)" value={basis} onChange={setBasis} />
          <TextField label="Impact assessment reference" value={impact} onChange={setImpact} />
          <TextField label="Lapses after (days, 1 to 90)" value={days} onChange={setDays} />
        </div>
      </div>
      {targets && parsed.problem ? <p role="alert" className="mt-2 text-xs text-danger-fg">{parsed.problem}</p> : null}
      <div className="mt-3"><Button isDisabled={!ok} pending={propose.isPending} onPress={() => propose.mutate()}>Propose</Button></div>
      <Fail e={propose.error} />
    </Card>
  );
}

function QueryRow({ q, me }: { q: FraudQuery; me: string | null }) {
  const b = queryButtons(q, me);
  const [note, setNote] = useState("");
  const act = useCellMutation((api, op: "replay" | "submit" | "approve" | "reject" | "retire") => api.verifyApi.fraudQueryAct(q.query_id, op, note), { invalidate: [KEY as never], success: "Recorded" });
  const st = QUERY_STATE[q.status] ?? { label: q.status, tone: "neutral" as const };
  return (
    <li className="space-y-1 rounded-md border border-line p-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{q.key.replaceAll("_", " ")}</span>
        <Badge tone={st.tone}>{st.label}</Badge>
        <span className="text-xs text-ink-muted">v{q.version}, drafted by {q.maker === me ? "you" : "a colleague"}</span>
      </div>
      <pre className="overflow-x-auto text-xs text-ink-muted">{JSON.stringify(q.params)}</pre>
      {q.replay ? <p className="text-xs text-ink-muted">Trial run {q.replay_current ? "matches this version" : "is out of date: run it again"}.</p> : <p className="text-xs text-ink-muted">Not tried yet. A trial run is needed before it can go for approval.</p>}
      {q.decision_note ? <p className="text-xs">Decision note: {q.decision_note}</p> : null}
      <div className="flex flex-wrap items-end gap-2">
        {(b.approve || b.reject || b.retire) ? <TextField label="Note" value={note} onChange={setNote} /> : null}
        {b.replay ? <Button variant="secondary" onPress={() => act.mutate("replay")}>Try it out</Button> : null}
        {b.submit ? <Button onPress={() => act.mutate("submit")}>Send for approval</Button> : null}
        {b.approve ? <Button isDisabled={note.trim().length < 3} onPress={() => act.mutate("approve")}>Approve</Button> : null}
        {b.reject ? <Button variant="secondary" isDisabled={note.trim().length < 3} onPress={() => act.mutate("reject")}>Reject</Button> : null}
        {b.retire ? <Button variant="secondary" isDisabled={note.trim().length < 3} onPress={() => act.mutate("retire")}>Retire</Button> : null}
      </div>
      <Fail e={act.error} />
    </li>
  );
}

/** Saved searches built from typed fields only: never free text, never a person's details. */
export function SavedQueries({ me }: { me: string | null }) {
  const list = useCellQuery([...KEY, "queries"], (api) => api.verifyApi.fraudQueries());
  const [types, setTypes] = useState<string[]>(["EXACT_REFERENCE"]);
  const [minStrength, setMinStrength] = useState("");
  const [minSessions, setMinSessions] = useState("");
  const [windowDays, setWindowDays] = useState("");
  const [risk, setRisk] = useState("");
  const [both, setBoth] = useState(false);
  const built = buildQueryParams({ types, minStrength, minSessions, windowDays, risk, both });
  const create = useCellMutation<void, unknown>((api) => api.verifyApi.fraudQueryCreate("saved_search", built.params), { invalidate: [KEY as never], success: "Draft saved" });
  const toggle = (t: string) => setTypes((c) => (c.includes(t) ? c.filter((x) => x !== t) : [...c, t]));
  return (
    <div className="space-y-4">
      <Card title="Saved queries" description="A query is a few typed fields. It is tried out, then a second person approves it before it is published. A weak or look-alike link only counts beside a stronger one.">
        <fieldset className="flex flex-wrap gap-3 text-sm">
          <legend className="mb-1 text-sm font-medium">Link types</legend>
          {EDGE_TYPES.map((t) => (
            <label key={t} className="flex items-center gap-1"><input type="checkbox" checked={types.includes(t)} onChange={() => toggle(t)} />{t.replaceAll("_", " ").toLowerCase()}</label>
          ))}
        </fieldset>
        <div className="mt-3 grid gap-3 sm:grid-cols-4">
          <Select label="Minimum strength" options={opts(STRENGTHS)} value={minStrength} onChange={setMinStrength} />
          <TextField label="Minimum sessions" value={minSessions} onChange={setMinSessions} />
          <TextField label="Window (days)" value={windowDays} onChange={setWindowDays} />
          <Select label="Risk class" options={opts(RISKS)} value={risk} onChange={setRisk} />
        </div>
        <label className="mt-3 flex items-center gap-2 text-sm"><input type="checkbox" checked={both} onChange={(e) => setBoth(e.target.checked)} />Needs a stronger link as well (required for weak links)</label>
        {built.problem ? <p role="alert" className="mt-2 text-xs text-danger-fg">{built.problem}</p> : null}
        <div className="mt-3"><Button isDisabled={built.problem !== null || types.length === 0} pending={create.isPending} onPress={() => create.mutate()}>Save as draft</Button></div>
        <Fail e={create.error} />
      </Card>
      <QueryView query={list}>{(d) => (d.items.length ? <ul className="space-y-2">{d.items.map((q) => <QueryRow key={q.query_id} q={q} me={me} />)}</ul> : <p className="text-sm text-ink-muted">No saved queries.</p>)}</QueryView>
    </div>
  );
}

function EntryRow({ e, me }: { e: FraudBlockEntry; me: string | null }) {
  const b = blockButtons(e, me);
  const [note, setNote] = useState("");
  const act = useCellMutation(
    (api, v: { op: "approve" | "reject" | "challenge" | "resolve" | "remove"; uphold?: boolean }) => api.verifyApi.fraudBlockAct(e.entry_id, v.op, { note, expected_version: e.entry_version, uphold: v.uphold }),
    { invalidate: [KEY as never], success: "Recorded" },
  );
  const st = BLOCK_STATE[e.status] ?? { label: e.status, tone: "neutral" as const };
  return (
    <li className="space-y-1 rounded-md border border-line p-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-mono text-xs">{e.entry_id}</span><Badge tone={st.tone}>{st.label}</Badge>
        <span>{e.reason_code.replaceAll("_", " ").toLowerCase()}</span>
        {e.review_due ? <Badge tone="warn">Review due</Badge> : null}
      </div>
      <p className="text-xs text-ink-muted">Lead {e.lead_id}. Basis {e.basis_ref}. {e.scope}; {e.matches_by}. Advice only: it never blocks anyone by itself.</p>
      {e.challenge_note ? <p className="text-xs">Challenge: {e.challenge_note}</p> : null}
      {e.outcome_note ? <p className="text-xs">Outcome: {e.outcome_note}</p> : null}
      <div className="flex flex-wrap items-end gap-2">
        <TextField label="Note" value={note} onChange={setNote} />
        {b.approve ? <Button isDisabled={note.trim().length < 3} onPress={() => act.mutate({ op: "approve" })}>Approve</Button> : null}
        {b.reject ? <Button variant="secondary" isDisabled={note.trim().length < 3} onPress={() => act.mutate({ op: "reject" })}>Reject</Button> : null}
        {b.challenge ? <Button variant="secondary" isDisabled={note.trim().length < 3} onPress={() => act.mutate({ op: "challenge" })}>Challenge</Button> : null}
        {b.resolve ? <><Button variant="secondary" isDisabled={note.trim().length < 3} onPress={() => act.mutate({ op: "resolve", uphold: true })}>Uphold entry</Button><Button isDisabled={note.trim().length < 3} onPress={() => act.mutate({ op: "resolve", uphold: false })}>Accept challenge</Button></> : null}
        {b.remove ? <Button variant="secondary" isDisabled={note.trim().length < 3} onPress={() => act.mutate({ op: "remove" })}>Remove</Button> : null}
      </div>
      <Fail e={act.error} />
    </li>
  );
}

/** The company's own advisory list. Exact reference match only, this company only, and always advice. */
export function Blocklist({ me }: { me: string | null }) {
  const list = useCellQuery([...KEY, "blocklist"], (api) => api.verifyApi.fraudBlocklist());
  const [lead, setLead] = useState("");
  const [reason, setReason] = useState(BLOCK_REASONS[0]!.id);
  const [basis, setBasis] = useState("");
  const [ref, setRef] = useState("");
  const add = useCellMutation<void, unknown>((api) => api.verifyApi.fraudBlockPropose(lead.trim(), reason, basis.trim()), { invalidate: [KEY as never], success: "Proposed: a second person must approve it", onSuccess: () => { setLead(""); setBasis(""); } });
  const check = useCellMutation<void, unknown>((api) => api.verifyApi.fraudBlockCheck(ref.trim()));
  return (
    <div className="space-y-4">
      <Banner tone="info" title="Advice only">An entry never blocks a person. It tells your own people that a reference matched something your analysts confirmed. It needs a confirmed lead and a second person, it expires, and anyone can challenge it.</Banner>
      <Card title="Propose an entry">
        <div className="grid gap-3 sm:grid-cols-3">
          <TextField label="Confirmed lead" value={lead} onChange={setLead} />
          <Select label="Reason" options={BLOCK_REASONS} value={reason} onChange={setReason} />
          <TextField label="Basis reference" value={basis} onChange={setBasis} />
        </div>
        <div className="mt-3"><Button isDisabled={!lead.trim() || !basis.trim()} pending={add.isPending} onPress={() => add.mutate()}>Propose entry</Button></div>
        <Fail e={add.error} />
      </Card>
      <Card title="Check a reference" description="Exact match only. No match means nothing is known, not that the person is clear.">
        <div className="flex flex-wrap items-end gap-2">
          <TextField label="Customer reference" value={ref} onChange={setRef} />
          <Button variant="secondary" isDisabled={!ref.trim()} pending={check.isPending} onPress={() => check.mutate()}>Check</Button>
        </div>
        {check.data ? <pre className="mt-2 overflow-x-auto text-xs">{JSON.stringify(check.data, null, 2)}</pre> : null}
        <Fail e={check.error} />
      </Card>
      <QueryView query={list}>{(d) => (d.items.length ? <ul className="space-y-2">{d.items.map((e) => <EntryRow key={e.entry_id} e={e} me={me} />)}</ul> : <p className="text-sm text-ink-muted">No entries.</p>)}</QueryView>
    </div>
  );
}

function Picture({ g }: { g: FraudGraph }) {
  const { nodes, lines } = layoutGraph(g);
  return (
    <svg viewBox="0 0 360 360" role="img" aria-label={`Link picture: ${g.nodes.length} sessions and ${g.edges.length} links. Solid lines are strong links, dashed lines are weak.`} className="h-72 w-72 rounded-md border border-line">
      {lines.map((l) => <line key={l.id} x1={l.x1} y1={l.y1} x2={l.x2} y2={l.y2} stroke="currentColor" strokeWidth={l.weak ? 1 : 2} strokeDasharray={l.weak ? "4 3" : undefined} opacity={0.6} />)}
      {nodes.map((n) => <circle key={n.id} cx={n.x} cy={n.y} r={n.seed ? 9 : 6} fill={n.seed ? "currentColor" : "none"} stroke="currentColor"><title>{n.id}</title></circle>)}
    </svg>
  );
}

/** The link picture round one session, as it is now or as of a past time, with a masked, logged export. */
export function GraphView() {
  const [seed, setSeed] = useState("");
  const [at, setAt] = useState("");
  const [depth, setDepth] = useState("2");
  const [go, setGo] = useState<{ seed: string; at: string; depth: number } | null>(null);
  const [purpose, setPurpose] = useState("fraud_investigation");
  const [reason, setReason] = useState("");
  const [fmt, setFmt] = useState("csv");
  const [exportError, setExportError] = useState<string | null>(null);
  const d = Math.min(10, Math.max(0, Number(depth) || 2));
  const q = useCellQuery([...KEY, "graph", go?.seed ?? "", go?.at ?? "", go?.depth ?? 0], (api) => (go!.at ? api.verifyApi.fraudGraphAsOf(go!.seed, new Date(go!.at).toISOString(), go!.depth) : api.verifyApi.fraudGraph(go!.seed, go!.depth)), { enabled: go !== null });
  const [edgeReason, setEdgeReason] = useState("");
  const challenge = useCellMutation((api, v: { id: string; version: number; action: string }) => api.verifyApi.fraudEdgeChallenge(v.id, v.action, edgeReason, v.version), { invalidate: [KEY as never], success: "Recorded" });
  async function download() {
    setExportError(null);
    try {
      const url = `/api/bff/v1/verify-api/fraud/graphs/${encodeURIComponent(go!.seed)}/export?format=${fmt}&purpose=${purpose}&reason=${encodeURIComponent(reason)}&depth=${go!.depth}`;
      const res = await fetch(url, { credentials: "same-origin", cache: "no-store" });
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.message ?? "The export was refused.");
      const a = document.createElement("a");
      a.href = URL.createObjectURL(await res.blob());
      a.download = `fraud-graph.${fmt}`;
      a.click();
      URL.revokeObjectURL(a.href);
    } catch (e) {
      setExportError(err(e));
    }
  }
  return (
    <div className="space-y-4">
      <Card title="Link picture" description="Sessions are shown masked. A line is a link between two sessions, not proof about a person. Dashed lines are weak.">
        <div className="grid gap-3 sm:grid-cols-4">
          <TextField label="Session" value={seed} onChange={setSeed} />
          <TextField label="As of (optional, date and time)" type="datetime-local" value={at} onChange={setAt} />
          <TextField label="Depth (0 to 10)" value={depth} onChange={setDepth} />
          <div className="flex items-end"><Button isDisabled={!seed.trim()} onPress={() => setGo({ seed: seed.trim(), at, depth: d })}>Show</Button></div>
        </div>
      </Card>
      {go ? (
        <QueryView query={q}>
          {(g) => (
            <div className="space-y-3">
              {g.source_gap ? <Banner tone="warn" title="Some links were withdrawn">Part of this picture was retracted or erased, so it may be incomplete.</Banner> : null}
              {g.has_more ? <Banner tone="info" title="More not shown">The picture stops at its size limit. Narrow the depth.</Banner> : null}
              <div className="flex flex-wrap gap-4"><Picture g={g} />
                <div className="min-w-64 flex-1">
                  <DataTable
                    caption="Links"
                    columns={[
                      { key: "t", header: "Link", render: (e) => e.type.replaceAll("_", " ").toLowerCase() },
                      { key: "s", header: "Strength", render: (e) => <Badge tone={e.weak_only ? "warn" : "info"}>{e.strength.toLowerCase()}</Badge> },
                      { key: "st", header: "State", render: (e) => e.status.toLowerCase() },
                      { key: "a", header: "", render: (e) => <Button size="sm" variant="secondary" isDisabled={edgeReason.trim().length < 3} onPress={() => challenge.mutate({ id: e.edge_id, version: e.edge_version, action: "EXCLUDE" })}>Exclude</Button> },
                    ]}
                    rows={g.edges}
                    rowKey={(e) => e.edge_id}
                    empty="No links."
                  />
                  <TextField label="Reason to exclude a link" value={edgeReason} onChange={setEdgeReason} />
                  <Fail e={challenge.error} />
                </div>
              </div>
              <Card title="Export a masked copy" description="Logged with the purpose and reason. The file is masked and you must delete it after 24 hours.">
                <div className="grid gap-3 sm:grid-cols-4">
                  <Select label="Format" options={[{ id: "csv", label: "CSV" }, { id: "svg", label: "SVG picture" }]} value={fmt} onChange={setFmt} />
                  <Select label="Purpose" options={[{ id: "fraud_investigation", label: "Fraud investigation" }, { id: "audit_review", label: "Audit review" }]} value={purpose} onChange={setPurpose} />
                  <div className="sm:col-span-2"><TextField label="Reason" value={reason} onChange={setReason} /></div>
                </div>
                <div className="mt-3"><Button variant="secondary" isDisabled={reason.trim().length < 5} onPress={() => void download()}>Download</Button></div>
                {exportError ? <Banner tone="danger" title="Not exported">{exportError}</Banner> : null}
              </Card>
            </div>
          )}
        </QueryView>
      ) : null}
    </div>
  );
}

/** Is the graph being fed, what has it been right about, and every number defined once. */
export function QualityAndNumbers() {
  const quality = useCellQuery([...KEY, "quality"], (api) => api.verifyApi.fraudQuality());
  const analytics = useCellQuery([...KEY, "analytics"], (api) => api.verifyApi.fraudAnalytics());
  const metrics = useCellQuery([...KEY, "metrics"], (api) => api.verifyApi.fraudMetrics());
  return (
    <div className="space-y-4">
      <QueryView query={quality}>
        {(d) => (
          <Card title="Data quality" description="A source that goes quiet is missing data. It is never shown as the risk going down.">
            {d.warning ? <Banner tone="warn" title="Missing data">{d.warning}</Banner> : null}
            <p className="mt-2 text-sm">{d.coverage.with_observation} of {d.coverage.sessions} sessions read in ({shareText(d.coverage.share_observed)}). Last 24 hours: {d.last_24h.sessions} sessions, {d.last_24h.observations_read} read.</p>
            <DataTable caption="Sources" columns={[{ key: "s", header: "Source", render: (r) => r.source }, { key: "st", header: "State", render: (r) => SOURCE_STATE[r.state] ?? r.state }, { key: "l", header: "Last read", render: (r) => r.last_ingested ?? "never" }]} rows={d.sources} rowKey={(r) => r.source} empty="No sources." />
            {d.quarantined.length ? <ul className="mt-2 list-disc pl-5 text-sm">{d.quarantined.map((x) => <li key={x.source + x.reason}>{x.count} from {x.source} set aside: {x.reason}</li>)}</ul> : null}
            <p className="mt-2 text-xs text-ink-muted">{d.retention.note} {d.retention.expiring_within_30_days} signals expire within 30 days.</p>
          </Card>
        )}
      </QueryView>
      <QueryView query={analytics}>
        {(a) => (
          <Card title="What the graph got right and wrong" description={a.fairness_note}>
            <p className="text-sm">Reviewed by a person: {String(a.quality.labelled)}. Precision: {shareText(a.quality.precision)}{a.quality.reliable === false ? " (too few reviews to rely on)" : ""}. Inconclusive {a.inconclusive}, not reviewed {a.unreviewed}. Average handling {a.mean_handling_hours ?? "n/a"} hours over {a.handled_leads} leads.</p>
            {[["By rule", a.by_rule], ["By country", a.by_country]].map(([title, rows]) => (
              <DataTable key={String(title)} caption={String(title)} columns={[{ key: "g", header: "Group", render: (r) => r.group }, { key: "n", header: "Reviewed", render: (r) => String(r.labelled) }, { key: "c", header: "Confirmed", render: (r) => shareText(r.confirmed_share) }]} rows={rows as typeof a.by_rule} rowKey={(r) => r.group} empty="Nothing to show yet." />
            ))}
            <p className="mt-2 text-xs text-ink-muted">{a.prevented_loss_note}</p>
          </Card>
        )}
      </QueryView>
      <QueryView query={metrics}>
        {(m) => (
          <Card title="Every number, defined" description={m.reconciliation}>
            <dl className="grid gap-2 text-sm sm:grid-cols-2">
              {Object.entries(m.values).map(([k, v]) => (
                <div key={k}><dt className="font-medium">{k.replaceAll("_", " ")}: {String(v ?? "n/a")}</dt><dd className="text-xs text-ink-muted">{m.definitions[k] ?? ""}</dd></div>
              ))}
            </dl>
          </Card>
        )}
      </QueryView>
    </div>
  );
}
