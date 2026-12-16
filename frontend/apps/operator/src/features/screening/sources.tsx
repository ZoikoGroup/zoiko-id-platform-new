"use client";

import type { ScreeningRelease, ScreeningSource, ScreeningSourceId } from "@zoiko/api-client";
import { Badge, Banner, Button, Card, DataTable, DateTime, KeyValues, PageHeader, SummaryStrip, Tabs, type Column } from "@zoiko/ui";
import { useState } from "react";

import { QueryView, useCellMutation, useCellQuery } from "@/lib/op";

import { useSingleApprover } from "../commercial/mode";
import { Mono, RegError } from "../regulatory/common";

import { actionsFor, approvalCounts, approvalsRequired, codeText, flagsToAcknowledge, FRESHNESS, shortDigest, SOURCE_NAMES, sourceStatus, STATE, summarize, visibleSources } from "./source-logic";

const KEY = ["screening", "sources"] as const;

function Comparison({ releaseId }: { releaseId: string }) {
  const q = useCellQuery([...KEY, "comparison", releaseId], (api) => api.regulatory.screeningComparison(releaseId));
  return (
    <QueryView query={q}>
      {(d) => (
        <div className="space-y-1 text-sm">
          <p>
            Against the release in use: <strong>{d.added}</strong> added, <strong>{d.removed}</strong> removed, <strong>{d.changed}</strong> changed.
            {!d.against_active ? " There is no release in use yet, so every entry is new." : ""}
          </p>
          {d.removed ? <p className="text-ink-muted">Removed entries are delistings: each case that relied on one is looked at again as a new version. First references: {d.removed_refs.slice(0, 8).join(", ")}.</p> : null}
        </div>
      )}
    </QueryView>
  );
}

function ReleaseRow({ r, single, onChanged }: { r: ScreeningRelease; single: boolean; onChanged: () => void }) {
  const needed = approvalsRequired(single);
  const [acknowledged, setAcknowledged] = useState<string[]>([]);
  const [showDiff, setShowDiff] = useState(false);
  const flags = flagsToAcknowledge(r);
  const counts = approvalCounts(r);
  const can = actionsFor(r);
  const refresh = { invalidate: [KEY as never], onSuccess: onChanged };
  const approve = useCellMutation((api, ack: string[]) => api.regulatory.screeningApprove(r.release_id, ack), { ...refresh, success: "Approval recorded" });
  const publish = useCellMutation<void, unknown>((api) => api.regulatory.screeningPublish(r.release_id), { ...refresh, success: "Now the corpus screening reads" });
  const approveBack = useCellMutation<void, unknown>((api) => api.regulatory.screeningApproveRollback(r.release_id), { ...refresh, success: "Rollback approval recorded" });
  const rollback = useCellMutation<void, unknown>((api) => api.regulatory.screeningRollback(r.release_id), { ...refresh, success: "Restored as the corpus screening reads" });
  const allAcknowledged = flags.every((f) => acknowledged.includes(f));
  return (
    <Card
      title={`${shortDigest(r.receipt.sha256)} · ${r.receipt.item_count} entries`}
      description={single ? `Fetched ${new Date(r.receipt.fetched_at).toLocaleString()}. Inactive until it is approved and published; every step is recorded under the operator who took it.` : `Fetched ${new Date(r.receipt.fetched_at).toLocaleString()}. Staged by a person who cannot approve or publish it.`}
    >
      <div className="space-y-3 text-sm">
        <p>
          <Badge tone={STATE[r.state].tone}>{STATE[r.state].text}</Badge>{" "}
          {r.state === "VALIDATED" ? `${counts.publish} of ${needed} ${needed === 1 ? "approval" : "approvals"}.` : null}
          {r.state === "SUPERSEDED" ? `${counts.rollback} of ${needed} rollback ${needed === 1 ? "approval" : "approvals"}.` : null}
        </p>
        {r.blocked.length ? (
          <Banner tone="danger" title="Quarantined: this file can never be released">
            <ul className="list-disc pl-5">{r.blocked.map((c) => <li key={c}>{codeText(c)}</li>)}</ul>
          </Banner>
        ) : null}
        {r.flags.length ? (
          <div>
            <p className="font-medium text-ink">Anomalies each approver must acknowledge</p>
            <ul className="space-y-1">
              {flags.map((f) => (
                <li key={f}>
                  <label className="flex items-start gap-2">
                    <input type="checkbox" checked={acknowledged.includes(f)} disabled={!can.approve} onChange={() => setAcknowledged((a) => (a.includes(f) ? a.filter((x) => x !== f) : [...a, f]))} />
                    <span>{codeText(f)}</span>
                  </label>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {r.state === "VALIDATED" && r.publishable.length ? (
          <ul className="list-disc pl-5 text-ink-muted">{r.publishable.map((c) => <li key={c}>{codeText(c)}</li>)}</ul>
        ) : null}
        {r.state !== "QUARANTINED" ? (
          <>
            <Button variant="secondary" onPress={() => setShowDiff((v) => !v)}>{showDiff ? "Hide changes" : "Compare with the release in use"}</Button>
            {showDiff ? <Comparison releaseId={r.release_id} /> : null}
          </>
        ) : null}
        <div className="flex flex-wrap gap-2">
          {can.approve ? <Button variant="secondary" pending={approve.isPending} isDisabled={!allAcknowledged} onPress={() => approve.mutate(acknowledged)}>Approve</Button> : null}
          {can.approve ? <Button pending={publish.isPending} isDisabled={!can.publish} onPress={() => publish.mutate()}>Publish</Button> : null}
          {can.rollback ? <Button variant="secondary" pending={approveBack.isPending} onPress={() => approveBack.mutate()}>Approve rolling back to this</Button> : null}
          {can.rollback ? <Button pending={rollback.isPending} isDisabled={counts.rollback < needed} onPress={() => rollback.mutate()}>Roll back to this</Button> : null}
        </div>
        {[approve, publish, approveBack, rollback].map((m, i) => (m.error ? <RegError key={i} error={m.error} /> : null))}
      </div>
    </Card>
  );
}

function SourceCard({ s, selected, onOpen }: { s: ScreeningSource; selected: boolean; onOpen: () => void }) {
  const status = sourceStatus(s);
  const a = s.active_release;
  return (
    <article
      aria-label={s.source_id}
      className={`flex flex-col gap-3 rounded-card border bg-surface p-4 shadow-card ${selected ? "border-brand-500 ring-1 ring-brand-500" : "border-border"}`}
    >
      <header className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <Mono>{s.source_id}</Mono>
          <h3 className="mt-1 text-sm font-semibold text-ink">{SOURCE_NAMES[s.source_id]}</h3>
          <p className="text-xs text-ink-subtle">{s.publisher ?? "Publisher not recorded"}</p>
        </div>
        <Badge tone={status.tone}>{status.label}</Badge>
      </header>
      <p className="text-xs text-ink-muted">{status.reason}</p>
      <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-sm">
        <div>
          <dt className="text-xs text-ink-subtle">Release in use</dt>
          <dd>{a ? <Mono>{shortDigest(a.sha256)}</Mono> : "none"}</dd>
        </div>
        <div>
          <dt className="text-xs text-ink-subtle">Entries</dt>
          <dd className="tabular">{a ? a.item_count.toLocaleString() : "—"}</dd>
        </div>
        <div>
          <dt className="text-xs text-ink-subtle">Last released</dt>
          <dd>{s.last_validated_at ? <DateTime value={s.last_validated_at} /> : "never"}</dd>
        </div>
        <div>
          <dt className="text-xs text-ink-subtle">Approval</dt>
          <dd>{s.awaiting_approval ? `${s.awaiting_approval} awaiting` : s.quarantined ? `${s.quarantined} quarantined` : "nothing waiting"}</dd>
        </div>
      </dl>
      <footer className="mt-auto flex items-center justify-between gap-2">
        <span className="text-xs text-ink-subtle">{s.release_count} {s.release_count === 1 ? "release" : "releases"} on record</span>
        <Button variant={selected ? "primary" : "secondary"} size="sm" onPress={onOpen}>{selected ? "Viewing" : "Open"}</Button>
      </footer>
    </article>
  );
}

function SourceFacts({ s }: { s: ScreeningSource }) {
  const status = sourceStatus(s);
  const a = s.active_release;
  return (
    <div className="space-y-4">
      <Banner tone={status.tone === "neutral" ? "info" : status.tone} title={status.label}>
        {status.reason}
      </Banner>
      <KeyValues
        columns={3}
        items={[
          ["Publisher", s.publisher ?? "—"],
          ["Served from", s.publisher_hosts.length ? <span key="h" className="font-mono text-xs">{s.publisher_hosts.join(", ")}</span> : "—"],
          ["File format", `${(s.format ?? "—").toUpperCase()}, ${s.file_count} ${s.file_count === 1 ? "file" : "files"}`],
          ["Download address", s.address_on_record ? "On record" : "None on record"],
          ["Corpus in use", <Badge key="f" tone={FRESHNESS[s.freshness].tone}>{FRESHNESS[s.freshness].text}</Badge>],
          ["Counts as stale after", `${s.max_age_hours} hours`],
          ["Release in use", a ? <Mono key="d">{shortDigest(a.sha256)}</Mono> : "none"],
          ["Entries in use", a ? a.item_count.toLocaleString() : "—"],
          ["Fetched", a ? <DateTime key="fa" value={a.fetched_at} /> : "—"],
          ["Published by the source", a?.published_at ? <DateTime key="pa" value={a.published_at} /> : "not stated"],
          ["Made the corpus in use", a?.activated_at ? <DateTime key="ac" value={a.activated_at} /> : "—"],
          ["Waiting / quarantined", `${s.awaiting_approval} / ${s.quarantined}`],
        ]}
      />
    </div>
  );
}

function History({ items, single, onChanged }: { items: ScreeningRelease[]; single: boolean; onChanged: () => void }) {
  if (!items.length) return <p className="text-ink-muted">No release has been fetched for this source yet.</p>;
  const columns: Column<ScreeningRelease>[] = [
    { key: "t", header: "Fetched", render: (r) => <DateTime value={r.receipt.fetched_at} />, sortValue: (r) => r.receipt.fetched_at },
    { key: "d", header: "Version", render: (r) => <Mono>{shortDigest(r.receipt.sha256)}</Mono> },
    { key: "n", header: "Entries", render: (r) => r.receipt.item_count.toLocaleString() },
    { key: "s", header: "State", render: (r) => <Badge tone={STATE[r.state].tone}>{STATE[r.state].text}</Badge> },
    { key: "a", header: "Approvals", render: (r) => (r.state === "VALIDATED" ? `${approvalCounts(r).publish} of ${approvalsRequired(single)}` : r.state === "QUARANTINED" ? "never" : `${approvalCounts(r).publish}`) },
    { key: "u", header: "In use", render: (r) => (r.activated_at ? <DateTime value={r.activated_at} /> : "—") },
  ];
  return (
    <div className="space-y-4">
      <DataTable<ScreeningRelease> caption="Release history, newest first" rows={items} rowKey={(r) => r.release_id} columns={columns} empty="No releases." />
      <div className="space-y-3">{items.map((r) => <ReleaseRow key={r.release_id} r={r} single={single} onChanged={onChanged} />)}</div>
    </div>
  );
}

function SourceDetail({ source }: { source: ScreeningSource }) {
  const single = useSingleApprover();
  const q = useCellQuery([...KEY, source.source_id], (api) => api.regulatory.screeningReleases(source.source_id));
  const fetch = useCellMutation<void, unknown>((api) => api.regulatory.screeningFetch(source.source_id), {
    invalidate: [KEY as never],
    success: single ? "Fetched and staged: inactive until it is approved and published" : "Fetched and staged: inactive until two others approve",
  });
  return (
    <Card
      title={`${source.source_id} · ${SOURCE_NAMES[source.source_id]}`}
      description={`Freshness follows the release, not the last attempt to fetch. A corpus older than ${source.max_age_hours} hours counts as stale.`}
      actions={<Button pending={fetch.isPending} isDisabled={!source.address_on_record} onPress={() => fetch.mutate()}>Fetch and stage</Button>}
    >
      <div className="space-y-3">
        {!source.address_on_record ? <Banner tone="warn" title="Nothing can be fetched">{source.unavailable_reason}</Banner> : null}
        {fetch.error ? <RegError error={fetch.error} /> : null}
        <Tabs
          label={`${source.source_id} details`}
          tabs={[
            { id: "overview", label: "Overview", content: <SourceFacts s={source} /> },
            { id: "history", label: "Release history", count: source.release_count, content: <QueryView query={q}>{(d) => <History items={d.items} single={single} onChanged={() => void q.refetch()} />}</QueryView> },
          ]}
        />
      </div>
    </Card>
  );
}

export function ScreeningSourcesPage() {
  const list = useCellQuery([...KEY], (api) => api.regulatory.screeningSources());
  const single = useSingleApprover();
  const [openId, setOpenId] = useState<ScreeningSourceId | null>(null);
  return (
    <>
      <PageHeader
        title="Sanctions sources"
        description={
          single
            ? "The official lists screening reads. A file is fetched from the publisher's recorded address, checked, and kept inactive until it is approved and published; each step is recorded under the operator who took it. A list that is stale or has never been released makes screening unavailable, never clear."
            : "The official lists screening reads. A file is fetched from the publisher's recorded address, checked, and kept inactive until two people other than the one who staged it approve it. A list that is stale or has never been released makes screening unavailable, never clear."
        }
        breadcrumbs={[{ label: "Screening" }, { label: "Sanctions sources" }]}
      />
      <div className="space-y-4">
        <QueryView query={list}>
          {(d) => {
            const items = visibleSources(d.items);
            const t = summarize(items);
            const open = items.find((s) => s.source_id === openId) ?? null;
            return (
              <>
                <SummaryStrip
                  label="Sanctions sources at a glance"
                  items={[
                    { label: "Sources in use", value: `${t.inUse} of ${t.total}`, tone: t.inUse === t.total ? "ok" : "warn" },
                    { label: "Fresh", value: t.fresh, tone: t.fresh === t.total ? "ok" : undefined },
                    { label: "Stale", value: t.stale, tone: t.stale ? "danger" : undefined },
                    { label: "Not yet released", value: t.notReleased, tone: t.notReleased ? "warn" : undefined },
                    { label: "Awaiting approval", value: t.awaiting },
                    { label: "Quarantined", value: t.quarantined, tone: t.quarantined ? "danger" : undefined },
                    { label: "No address", value: t.noAddress, tone: t.noAddress ? "warn" : undefined },
                  ]}
                />
                <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                  {items.map((s) => <SourceCard key={s.source_id} s={s} selected={s.source_id === openId} onOpen={() => setOpenId(s.source_id)} />)}
                </div>
                {open ? <SourceDetail source={open} /> : <p className="text-sm text-ink-muted">Open a source to see its release history, fetch a new file and approve or publish a staged one.</p>}
              </>
            );
          }}
        </QueryView>
      </div>
    </>
  );
}
