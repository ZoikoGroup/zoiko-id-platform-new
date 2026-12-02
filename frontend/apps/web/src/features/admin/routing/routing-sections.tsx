"use client";

import type { RouteAttemptView, RouteDecisionView, RouteRelease, RoutingCapability } from "@zoiko/api-client";
import { Banner, Button, Card, DataTable, DateTime, KeyValues, Select, StatusBadge, TextField, type Column } from "@zoiko/ui";
import { AlertTriangle, Check, Globe, Info, Search } from "lucide-react";
import { useMemo, useState } from "react";

import { ApiErrorView, QueryView, useCellMutation, useCellQuery } from "@/lib/cell";

import {
  CLAIM_GUARD,
  GATES,
  METHOD_OPTIONS,
  attemptActions,
  attemptHelp,
  buildCoverageCsv,
  capabilityEligibility,
  capabilityGaps,
  capabilityLiveState,
  capabilityNext,
  coverageRows,
  dataPathLine,
  decisionHeadline,
  evidenceLine,
  formatMethodLabel,
  hopsOutside,
  parseHops,
  preflightHeadline,
  reasonLine,
  rejectionLines,
  releaseNext,
} from "./routing-logic";

const CAP_KEY = ["admin", "routing", "capabilities"];
const REL_KEY = ["admin", "routing", "releases"];
const PAGE_SIZE = 25;

const ELIGIBILITY_OPTIONS = [
  { id: "", label: "All eligibility states" },
  { id: "ELIGIBLE", label: "Eligible" },
  { id: "BLOCKED", label: "Blocked" },
  { id: "UNKNOWN", label: "Unknown" },
] as const;

/** Coverage by tier and live provider capability matrix from cells only. Nothing here is synthetic. */
export function CoverageSection({ onInspect }: { onInspect?: () => void }) {
  const [method, setMethod] = useState("");
  const [eligibilityFilter, setEligibilityFilter] = useState("");
  const [regionFilter, setRegionFilter] = useState("");
  const [search, setSearch] = useState("");
  const [showFilters, setShowFilters] = useState(false);
  const [page, setPage] = useState(0);

  const cov = useCellQuery(["admin", "routing", "coverage", method], (api) => api.routing.coverage(method || undefined));
  const caps = useCellQuery(CAP_KEY, (api) => api.routing.capabilities());

  const now = useMemo(() => new Date(), []);

  const regionOptions = useMemo(() => {
    const regions = new Set<string>();
    for (const c of caps.data?.items ?? []) {
      for (const r of c.regions ?? []) {
        if (r) regions.add(r);
      }
    }
    return [{ id: "", label: "All regions" }, ...[...regions].sort().map((r) => ({ id: r, label: r }))];
  }, [caps.data]);

  const enrichedRows = useMemo(() => {
    return (caps.data?.items ?? []).map((c) => ({
      cap: c,
      elig: capabilityEligibility(c, now),
      live: capabilityLiveState(c),
    }));
  }, [caps.data, now]);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return enrichedRows.filter(({ cap, elig, live }) => {
      if (method && cap.method !== method) return false;
      if (eligibilityFilter && elig.status !== eligibilityFilter) return false;
      if (regionFilter && !(cap.regions ?? []).includes(regionFilter)) return false;
      if (!q) return true;
      const hay = [
        cap.provider_id,
        cap.product ?? "",
        cap.method,
        formatMethodLabel(cap.method),
        ...(cap.countries ?? []),
        ...(cap.regions ?? []),
        ...(cap.channels ?? []),
        elig.label,
        live.label,
      ]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [enrichedRows, method, eligibilityFilter, regionFilter, search]);

  const totalPages = Math.max(1, Math.ceil(filteredRows.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages - 1);
  const pagedRows = filteredRows.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);

  const eligibleCount = filteredRows.filter((r) => r.elig.status === "ELIGIBLE").length;
  const blockedCount = filteredRows.filter((r) => r.elig.status === "BLOCKED").length;
  const unknownCount = filteredRows.filter((r) => r.elig.status === "UNKNOWN").length;

  const hasActiveFilter = Boolean(method || eligibilityFilter || regionFilter || search.trim());
  const methodLabel = METHOD_OPTIONS.find((m) => m.id === method)?.label ?? formatMethodLabel(method);
  const eligibilityLabel = ELIGIBILITY_OPTIONS.find((e) => e.id === eligibilityFilter)?.label ?? "All eligibility states";

  function handleExport() {
    if (filteredRows.length === 0) return;
    const csv = buildCoverageCsv(
      filteredRows.map(({ cap, elig, live }) => ({
        market: cap.countries?.length ? cap.countries.join(" / ") : "All markets",
        provider: cap.provider_id,
        product: cap.product ? cap.product.toUpperCase() : "—",
        method: formatMethodLabel(cap.method),
        eligibility: elig.label,
        liveState: live.label,
      })),
    );
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "coverage-matrix.csv";
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-4">
      <div className="overflow-hidden rounded-2xl border border-border/90 bg-surface shadow-[0_2px_8px_rgba(7,20,38,0.05)]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/80 px-5 py-4">
          <div className="flex min-w-0 items-center gap-3.5">
            <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-[#EFF6FF] text-[#2563EB] dark:bg-brand-50 dark:text-brand-500">
              <Globe aria-hidden="true" className="size-5" />
            </span>
            <div className="min-w-0">
              <h2 className="font-serif text-base font-bold leading-snug text-ink sm:text-lg">Market coverage matrix</h2>
              <p className="mt-0.5 text-sm text-ink-muted">
                Eligibility and live state are shown separately. Unknown is not unsupported.
              </p>
            </div>
          </div>
          <Button variant="secondary" className="min-h-10 shrink-0" isDisabled={filteredRows.length === 0} onPress={handleExport}>
            Export
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-2 px-5 pt-4">
          <span className="inline-flex items-center rounded-full bg-[#EFF6FF] px-3.5 py-1 text-xs font-bold text-[#1D4ED8] dark:bg-brand-50 dark:text-brand-500">
            Method: {methodLabel}
          </span>
          <span className="inline-flex items-center rounded-full bg-[#EFF6FF] px-3.5 py-1 text-xs font-bold text-[#1D4ED8] dark:bg-brand-50 dark:text-brand-500">
            Eligibility: {eligibilityLabel}
          </span>
          <span className="inline-flex items-center rounded-full bg-[#EFF6FF] px-3.5 py-1 text-xs font-bold text-[#1D4ED8] dark:bg-brand-50 dark:text-brand-500">
            Region: {regionFilter || "All regions"}
          </span>
          {hasActiveFilter ? (
            <button
              type="button"
              onClick={() => {
                setMethod("");
                setEligibilityFilter("");
                setRegionFilter("");
                setSearch("");
                setPage(0);
              }}
              className="ms-1 text-xs font-semibold text-[#2563EB] underline-offset-2 hover:underline dark:text-brand-500"
            >
              Reset
            </button>
          ) : null}
        </div>

        <div className="space-y-3 border-b border-border/80 px-5 py-4">
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative min-w-56 flex-1">
              <Search
                aria-hidden="true"
                className="pointer-events-none absolute start-3.5 top-1/2 size-4 -translate-y-1/2 text-ink-subtle"
              />
              <input
                type="search"
                aria-label="Search market, provider, method or product"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(0);
                }}
                placeholder="Search market, provider, method or product"
                className="min-h-11 w-full rounded-lg border border-border bg-surface pe-3.5 ps-10 text-sm text-ink placeholder:text-ink-subtle outline-none transition-colors focus:border-[#2563EB] focus:ring-2 focus:ring-[#2563EB]/20"
              />
            </div>
            <Button
              variant="secondary"
              className="min-h-11 shrink-0"
              aria-expanded={showFilters}
              onPress={() => setShowFilters((v) => !v)}
            >
              Filters
            </Button>
          </div>

          {showFilters ? (
            <div className="grid gap-3 rounded-xl border border-border/70 bg-canvas/60 p-4 sm:grid-cols-3">
              <Select
                label="Method"
                value={method}
                onChange={(v) => {
                  setMethod(v);
                  setPage(0);
                }}
                options={[...METHOD_OPTIONS]}
              />
              <Select
                label="Eligibility"
                value={eligibilityFilter}
                onChange={(v) => {
                  setEligibilityFilter(v);
                  setPage(0);
                }}
                options={[...ELIGIBILITY_OPTIONS]}
              />
              <Select
                label="Region"
                value={regionFilter}
                onChange={(v) => {
                  setRegionFilter(v);
                  setPage(0);
                }}
                options={regionOptions}
              />
            </div>
          ) : null}
        </div>

        <QueryView query={caps} loadingRows={3}>
          {() =>
            pagedRows.length === 0 ? (
              <div className="px-5 py-10 text-center">
                <p className="font-serif text-base font-bold text-ink">
                  {hasActiveFilter ? "No capabilities match these filters" : "No provider capabilities registered yet"}
                </p>
                <p className="mt-1 text-sm text-ink-muted">
                  {hasActiveFilter
                    ? "Try clearing one of the filters or search terms above."
                    : "Register and approve a provider capability under Providers & data paths to populate live market coverage."}
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[720px] text-left text-sm">
                  <thead>
                    <tr className="bg-[#F1F5F9]/90 text-xs font-bold uppercase tracking-wide text-ink-muted dark:bg-sunken">
                      <th className="py-3 pe-4 ps-6">Market</th>
                      <th className="px-4 py-3">Product</th>
                      <th className="px-4 py-3">Method</th>
                      <th className="px-4 py-3">Eligibility</th>
                      <th className="px-4 py-3">Live state</th>
                      <th className="py-3 pe-6 ps-4 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/80">
                    {pagedRows.map(({ cap, elig, live }) => {
                      const markets = cap.countries?.length ? cap.countries.join(", ") : "All markets";
                      const softAction = elig.status !== "ELIGIBLE" || live.status !== "HEALTHY";
                      return (
                        <tr key={`${cap.provider_id}/${cap.method}`} className="transition-colors hover:bg-hover/40">
                          <td className="py-4 pe-4 ps-6">
                            <div className="font-bold text-ink">{markets}</div>
                            <div className="mt-0.5 text-xs text-ink-subtle">{cap.provider_id}</div>
                          </td>
                          <td className="px-4 py-4">
                            <div className="text-ink">{cap.product ? cap.product.toUpperCase() : "—"}</div>
                            {cap.channels?.length ? (
                              <div className="mt-0.5 text-xs text-ink-subtle">{cap.channels.join(", ")}</div>
                            ) : null}
                          </td>
                          <td className="px-4 py-4 text-ink">{formatMethodLabel(cap.method)}</td>
                          <td className="px-4 py-4">
                            <EligibilityPill status={elig.status} label={elig.label} detail={elig.detail} />
                          </td>
                          <td className="px-4 py-4">
                            <LiveStatePill status={live.status} label={live.label} />
                          </td>
                          <td className="py-4 pe-6 ps-4 text-right">
                            <Button
                              size="sm"
                              variant="secondary"
                              className={softAction ? "opacity-75" : ""}
                              onPress={() => onInspect?.()}
                            >
                              Inspect route
                            </Button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )
          }
        </QueryView>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/80 px-5 py-3 text-xs text-ink-muted">
          <div>
            Eligible: {eligibleCount} · Blocked: {blockedCount} · Unknown: {unknownCount}
          </div>
          <div>
            {filteredRows.length} {filteredRows.length === 1 ? "capability" : "capabilities"}
          </div>
          <div className="flex items-center gap-2">
            <span>{PAGE_SIZE} per page</span>
            {totalPages > 1 ? (
              <>
                <button
                  type="button"
                  disabled={safePage === 0}
                  onClick={() => setPage((p) => Math.max(0, p - 1))}
                  className="rounded border border-border px-2 py-0.5 font-medium text-ink disabled:opacity-40"
                >
                  Prev
                </button>
                <span>
                  {safePage + 1} / {totalPages}
                </span>
                <button
                  type="button"
                  disabled={safePage >= totalPages - 1}
                  onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
                  className="rounded border border-border px-2 py-0.5 font-medium text-ink disabled:opacity-40"
                >
                  Next
                </button>
              </>
            ) : null}
          </div>
        </div>
      </div>

      <Card
        title="Coverage by tier"
        description="Countries and document types counted from approved, current cells. A cell with missing or expired evidence is unknown and is not counted as available."
      >
        <QueryView query={cov} loadingRows={3}>
          {(c) => (
            <div className="space-y-3">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="text-ink-muted">
                    <th className="py-1 pr-3">Status</th>
                    <th className="pr-3">Countries</th>
                    <th>Document types</th>
                  </tr>
                </thead>
                <tbody>
                  {coverageRows(c).map((r) => (
                    <tr key={r.tier} className="border-t border-line">
                      <td className="py-1.5 pr-3 font-medium text-ink">{r.words}</td>
                      <td className="pr-3">{r.countries}</td>
                      <td>{r.specimens}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="text-sm text-ink-muted">
                {c.unknown_cells} {c.unknown_cells === 1 ? "cell is" : "cells are"} unknown because evidence is missing. As of <DateTime value={c.as_of} />.
              </p>
            </div>
          )}
        </QueryView>
      </Card>

      <div
        role="note"
        className="flex items-start gap-3.5 rounded-2xl border border-[#BFDBFE] bg-[#EFF6FF]/90 px-5 py-4 text-sm dark:border-brand-700/50 dark:bg-brand-950/30 sm:items-center"
      >
        <Info aria-hidden="true" className="mt-0.5 size-6 shrink-0 text-[#2563EB] dark:text-brand-400 sm:mt-0" />
        <p className="leading-relaxed text-ink">
          <span className="me-2 font-extrabold tracking-tight text-[#2563EB] dark:text-brand-400">
            SNAPSHOT{cov.data?.as_of ? <> · <DateTime value={cov.data.as_of} /></> : null}
          </span>
          Coverage is not availability, and availability is not authorization.
          {cov.data ? ` ${cov.data.unknown_cells} unknown ${cov.data.unknown_cells === 1 ? "cell" : "cells"}.` : ""}
        </p>
      </div>
    </div>
  );
}

function EligibilityPill({
  status,
  label,
  detail,
}: {
  status: "ELIGIBLE" | "BLOCKED" | "UNKNOWN";
  label: string;
  detail: string;
}) {
  if (status === "ELIGIBLE") {
    return (
      <span
        title={detail}
        className="inline-flex items-center gap-1.5 rounded-full bg-[#DCFCE7] px-3 py-1 text-xs font-bold text-[#15803D] dark:bg-emerald-950/60 dark:text-emerald-300"
      >
        <Check aria-hidden="true" className="size-3.5" />
        {label}
      </span>
    );
  }
  if (status === "BLOCKED") {
    return (
      <span
        title={detail}
        className="inline-flex items-center gap-1.5 rounded-full bg-[#FEF3C7] px-3 py-1 text-xs font-bold text-[#B45309] dark:bg-amber-950/60 dark:text-amber-300"
      >
        <AlertTriangle aria-hidden="true" className="size-3.5" />
        {label}
      </span>
    );
  }
  return (
    <span
      title={detail}
      className="inline-flex items-center gap-1.5 rounded-full bg-[#F1F5F9] px-3 py-1 text-xs font-bold text-[#475569] dark:bg-sunken dark:text-ink-muted"
    >
      <Info aria-hidden="true" className="size-3.5" />
      {label}
    </span>
  );
}

function LiveStatePill({
  status,
  label,
}: {
  status: "HEALTHY" | "NOT_ENABLED" | "DEGRADED" | "DOWN" | "UNKNOWN";
  label: string;
}) {
  if (status === "HEALTHY") {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-[#DCFCE7] px-3 py-1 text-xs font-bold text-[#15803D] dark:bg-emerald-950/60 dark:text-emerald-300">
        <Check aria-hidden="true" className="size-3.5" />
        {label}
      </span>
    );
  }
  if (status === "NOT_ENABLED") {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-[#F1F5F9] px-3 py-1 text-xs font-bold text-[#475569] dark:bg-sunken dark:text-ink-muted">
        <Info aria-hidden="true" className="size-3.5" />
        {label}
      </span>
    );
  }
  if (status === "DOWN") {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-[#FEE2E2] px-3 py-1 text-xs font-bold text-[#B91C1C] dark:bg-red-950/60 dark:text-red-300">
        <AlertTriangle aria-hidden="true" className="size-3.5" />
        {label}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-[#FEF3C7] px-3 py-1 text-xs font-bold text-[#B45309] dark:bg-amber-950/60 dark:text-amber-300">
      <AlertTriangle aria-hidden="true" className="size-3.5" />
      {label}
    </span>
  );
}

/** Providers, their evidence and where they would process data. A second person approves. */
export function ProvidersSection() {
  const list = useCellQuery(CAP_KEY, (api) => api.routing.capabilities());
  const [allowed, setAllowed] = useState("uk");
  const approve = useCellMutation((api, c: RoutingCapability) => api.routing.approveCapability(c.provider_id, c.method, "Evidence reviewed"), { invalidate: [CAP_KEY], success: "Approved" });
  const suspend = useCellMutation((api, c: RoutingCapability) => api.routing.suspendCapability(c.provider_id, c.method, "Suspended by an operator"), { invalidate: [CAP_KEY], success: "Suspended" });
  const allowedList = allowed.split(",").map((x) => x.trim()).filter(Boolean);
  const now = new Date();
  const columns: Column<RoutingCapability>[] = [
    { key: "p", header: "Provider", pinned: true, render: (c) => <span className="font-medium">{c.provider_id}</span>, sortValue: (c) => c.provider_id },
    { key: "m", header: "Method", render: (c) => c.method.toLowerCase().replaceAll("_", " ") },
    { key: "s", header: "State", render: (c) => <StatusBadge state={c.state} kind="Provider capability" /> },
    { key: "path", header: "Data path", render: (c) => { const d = dataPathLine(c, allowedList); return <span className={d.ok ? "" : "text-danger"}>{d.text}</span>; } },
    { key: "gaps", header: "Missing or weak", render: (c) => capabilityGaps(c, now).join(" ") || "Nothing recorded as missing" },
    {
      key: "act",
      header: "Next",
      align: "end",
      render: (c) => {
        const n = capabilityNext(c, null);
        return (
          <div className="flex items-center justify-end gap-2">
            <span className="text-xs text-ink-muted">{n.why}</span>
            {n.approve ? <Button size="xs" variant="secondary" onPress={() => approve.mutate(c)}>Approve</Button> : null}
            {c.state === "APPROVED" ? <Button size="xs" variant="secondary" onPress={() => suspend.mutate(c)}>Suspend</Button> : null}
          </div>
        );
      },
    },
  ];
  return (
    <Card title="Providers and data paths" description="A provider is eligible only with qualification, contract and a signed legal determination of its whole data path, each dated. Hosting in a region is not the same as processing only there.">
      <div className="space-y-4">
        <TextField label="Regions you allow (comma separated)" value={allowed} onChange={setAllowed} />
        <QueryView query={list} loadingRows={3}>
          {(d) => <DataTable caption="Provider capabilities" columns={columns} rows={d.items} rowKey={(c) => `${c.provider_id}/${c.method}`} />}
        </QueryView>
        {(approve.error ?? suspend.error) ? <ApiErrorView error={(approve.error ?? suspend.error)!} /> : null}
        <DataFlowCard allowed={allowedList} providers={[...new Set((list.data?.items ?? []).map((c) => c.provider_id))]} />
      </div>
    </Card>
  );
}

/** A provider's registered data-flow graph. A change stops routing to it until its legal determination covers the new graph. */
function DataFlowCard({ allowed, providers }: { allowed: string[]; providers: string[] }) {
  const [provider, setProvider] = useState("");
  const [text, setText] = useState("");
  const flow = useCellQuery(["admin", "routing", "data-flow", provider], (api) => api.routing.dataFlow(provider), { enabled: provider !== "" });
  const parsed = parseHops(text);
  const save = useCellMutation((api) => api.routing.recordDataFlow(provider, parsed.hops), { invalidate: [["admin", "routing", "data-flow", provider]], success: "Recorded" });
  return (
    <div className="space-y-3 rounded border border-line p-3">
      <p className="text-sm font-medium">Data flow</p>
      <p className="text-sm text-ink-muted">Every place data enters, travels, rests, is reached by support, analysed or measured, with its region. Changing the graph stops routing to the provider until legal has covered the new one.</p>
      <Select label="Provider" value={provider} onChange={setProvider} options={[{ id: "", label: "Choose a provider" }, ...providers.map((p) => ({ id: p, label: p }))]} />
      {provider ? (
        <QueryView query={flow} loadingRows={2}>
          {(f) => (
            <div className="space-y-1 text-sm">
              <p className="font-mono text-xs break-all">
                Version {f.version}, {f.graph_digest}
              </p>
              <ul className="list-disc pl-5">
                {f.hops.map((h, i) => (
                  <li key={i} className={allowed.includes(h.region) ? "" : "text-danger"}>
                    {h.kind.toLowerCase().replaceAll("_", " ")}: {h.party}, {h.region}, {h.data_class.toLowerCase()}
                    {allowed.includes(h.region) ? "" : " (not an allowed region)"}
                  </li>
                ))}
              </ul>
              {hopsOutside(f, allowed).length ? <p className="text-danger">{hopsOutside(f, allowed).length} step(s) are outside the allowed regions, so this provider is not used.</p> : null}
            </div>
          )}
        </QueryView>
      ) : null}
      {provider ? (
        <>
          <TextField label="New version, one step per line: kind, party, region, data class" multiline rows={5} mono value={text} onChange={setText} placeholder={"ingress, provider, uk, media\nstorage, provider, uk, media"} errorMessage={text && parsed.problems.length ? parsed.problems[0] : undefined} />
          <Button isDisabled={!text.trim() || parsed.problems.length > 0} pending={save.isPending} onPress={() => save.mutate(undefined)}>
            Record this version
          </Button>
          {save.data ? <p className="text-sm text-ink-muted">{save.data.changed ? `Recorded as version ${save.data.version}. ${save.data.routing_effect ?? ""}` : "No change: that is the graph already on record."}</p> : null}
          {save.error ? <ApiErrorView error={save.error} /> : null}
        </>
      ) : null}
    </div>
  );
}

const SAMPLE = { product: "idv", purpose: "kyc", issuer_country: "GB", method: "DOCUMENT_FACE", channel: "web", allowed_regions: ["uk"], workflow_id: "default", workflow_version: "1" } as const;

/** What a proposed capability change would do, before anyone ships it. Nothing is stored and no provider is called. */
export function SimulationSection() {
  const [country, setCountry] = useState("GB");
  const [channel, setChannel] = useState("web");
  const [required, setRequired] = useState("yes");
  const [dropChannel, setDropChannel] = useState("");
  const [provider, setProvider] = useState("");
  const caps = useCellQuery(CAP_KEY, (api) => api.routing.capabilities());
  const run = useCellMutation((api) => {
    const proposed = provider && dropChannel ? [{ provider_id: provider.split("/")[0], method: provider.split("/")[1], manifest: { ...(caps.data?.items.find((c) => `${c.provider_id}/${c.method}` === provider) ?? {}), channels: (caps.data?.items.find((c) => `${c.provider_id}/${c.method}` === provider)?.channels ?? []).filter((x) => x !== dropChannel) } }] : [];
    return api.routing.preflight([{ ...SAMPLE, allowed_regions: [...SAMPLE.allowed_regions], issuer_country: country, channel: channel as "web", required: required === "yes" }], proposed);
  });
  const h = run.data ? preflightHeadline(run.data) : null;
  return (
    <Card title="Simulation and change impact" description="Try a change on a group of applicants and see who loses coverage first. It reads registered data only: nothing is stored, no provider is called, no customer is told.">
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <TextField label="Issuing country (two letters)" value={country} onChange={setCountry} />
          <Select label="Channel" value={channel} onChange={setChannel} options={[{ id: "web", label: "Web" }, { id: "ios", label: "iOS" }, { id: "android", label: "Android" }]} />
          <Select label="Is this group required?" value={required} onChange={setRequired} options={[{ id: "yes", label: "Yes: a loss blocks release" }, { id: "no", label: "No" }]} />
          <Select label="Change: provider" value={provider} onChange={setProvider} options={[{ id: "", label: "No change (baseline)" }, ...(caps.data?.items ?? []).map((c) => ({ id: `${c.provider_id}/${c.method}`, label: `${c.provider_id} (${c.method})` }))]} />
          <Select label="Change: it stops supporting" value={dropChannel} onChange={setDropChannel} options={[{ id: "", label: "Nothing" }, { id: "web", label: "Web" }, { id: "ios", label: "iOS" }, { id: "android", label: "Android" }]} />
        </div>
        <Button pending={run.isPending} onPress={() => run.mutate(undefined)}>Run the simulation</Button>
        {run.error ? <ApiErrorView error={run.error} /> : null}
        {run.data && h ? (
          <div className="space-y-3">
            <Banner tone={h.tone} title={h.text}>{run.data.note}</Banner>
            <ul className="space-y-1 text-sm">
              {run.data.rows.map((r, i) => (
                <li key={i}>
                  {r.scenario.issuer_country} / {r.scenario.channel}: {r.change.toLowerCase().replaceAll("_", " ")} (before {r.before ?? "no route"}, after {r.after ?? "no route"}){r.after_no_route_reasons.length ? `. ${r.after_no_route_reasons.map(reasonLine).join(" ")}` : ""}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
    </Card>
  );
}

function DecisionView({ d }: { d: RouteDecisionView }) {
  const h = decisionHeadline(d);
  return (
    <div className="space-y-4">
      <Banner tone={h.tone} title={h.text}>
        {d.no_route_reasons.length ? <ul className="list-disc pl-5">{d.no_route_reasons.map((r) => <li key={r}>{reasonLine(r)}</li>)}</ul> : d.caveat}
      </Banner>
      <KeyValues
        items={[
          ["Session", d.session_id],
          ["Route version", d.route_version],
          ["Resolver", d.algorithm_version],
          ["Recorded", <DateTime key="t" value={d.created_at} />],
          ["Decision digest", <span key="d" className="font-mono text-xs break-all">{d.decision_digest}</span>],
        ]}
      />
      {d.ranked.length ? (
        <div>
          <p className="mb-1 text-sm font-medium">Candidates that passed every hard gate, best first</p>
          <ol className="list-decimal pl-5 text-sm">
            {d.ranked.map((r) => <li key={r.provider_id}>{r.provider_id}: rank {r.rank}, p95 {r.p95_latency_ms} ms</li>)}
          </ol>
        </div>
      ) : null}
      {rejectionLines(d).length ? (
        <div>
          <p className="mb-1 text-sm font-medium">Rejected, and at which gate</p>
          <ul className="space-y-1 text-sm">
            {rejectionLines(d).map((r) => <li key={r.provider}><span className="font-mono text-xs">{r.provider}</span>: {r.gates.join("; ")}. {r.reasons.join(" ")}</li>)}
          </ul>
        </div>
      ) : null}
      {d.lineage ? <p className="text-sm text-ink-muted">Re-routed after {d.lineage.failed_provider} failed before anything was sent (decision {d.lineage.previous_decision.slice(0, 8)}).</p> : null}
      {d.notes.length ? <p className="text-sm text-ink-muted">{d.notes.join(" ")}</p> : null}
    </div>
  );
}

function AttemptView({ a }: { a: RouteAttemptView }) {
  const [reason, setReason] = useState("");
  const adv = useCellMutation((api, target: string) => api.routing.advance(a.attempt_id, { target, reason: reason || undefined }), { invalidate: [["admin", "routing", "attempt", a.attempt_id]], success: "Recorded" });
  return (
    <div className="space-y-2 rounded border border-line p-3">
      <p className="text-sm"><span className="font-medium">{a.provider_id}</span>: {attemptHelp(a.state)}</p>
      <ul className="text-xs text-ink-muted">
        {a.history.map((h) => <li key={h.seq}>{h.seq}. {h.from ?? "start"} to {h.to} by {h.actor.toLowerCase()}{h.reason ? ` (${h.reason})` : ""}</li>)}
      </ul>
      {attemptActions(a).length ? (
        <div className="flex flex-wrap items-end gap-2">
          <TextField label="Reason" value={reason} onChange={setReason} />
          {attemptActions(a).map((x) => <Button key={x.target} size="sm" variant="secondary" pending={adv.isPending} onPress={() => adv.mutate(x.target)}>{x.label}</Button>)}
        </div>
      ) : null}
      <div className="rounded bg-surface-sunken p-2 text-sm">
        <p className="font-medium">What the applicant is told: {a.applicant.title}</p>
        <p className="text-ink-muted">{a.applicant.body}</p>
        <p className="text-xs text-ink-muted">Next step for them: {a.applicant.next.toLowerCase().replaceAll("_", " ")}. {a.applicant.keeps_evidence ? "Their evidence is kept." : "They are asked to capture again."}</p>
      </div>
      <p className="text-xs text-ink-muted">{a.status_note}</p>
      {adv.error ? <ApiErrorView error={adv.error} /> : null}
    </div>
  );
}

/** One route decision from its recorded inputs, with every excluded candidate, and the attempts made under it. */
export function TraceSection() {
  const [id, setId] = useState("");
  const [asked, setAsked] = useState("");
  const q = useCellQuery(["admin", "routing", "decision", asked], (api) => api.routing.decision(asked), { enabled: asked !== "" });
  return (
    <Card title="Route trace and recovery" description="Why a provider was chosen and why every other one was not, from the recorded inputs. Routing selected, provider submitted, result pending and the final outcome are four different things.">
      <div className="space-y-4">
        <div className="flex flex-wrap items-end gap-3">
          <TextField label="Route decision ID" value={id} onChange={setId} mono />
          <Button isDisabled={!id.trim()} onPress={() => setAsked(id.trim())}>Show</Button>
        </div>
        {asked ? (
          <QueryView query={q} loadingRows={3}>
            {(d) => (
              <div className="space-y-4">
                <DecisionView d={d} />
                {d.evidence && d.evidence.length ? (
                  <div className="text-sm">
                    <p className="mb-1 font-medium">Recorded in the evidence ledger</p>
                    <ul className="list-disc pl-5 text-ink-muted">
                      {d.evidence.map((e, i) => (
                        <li key={i}>
                          {evidenceLine(e)} at <DateTime value={e.occurred_at} />
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : (
                  <p className="text-sm text-ink-muted">No evidence record was found for this decision.</p>
                )}
                {(d.attempts ?? []).map((a) => <AttemptLoader key={a.attempt_id} id={a.attempt_id} />)}
              </div>
            )}
          </QueryView>
        ) : null}
      </div>
    </Card>
  );
}

function AttemptLoader({ id }: { id: string }) {
  const q = useCellQuery(["admin", "routing", "attempt", id], (api) => api.routing.attempt(id));
  return <QueryView query={q} loadingRows={1}>{(a) => <AttemptView a={a} />}</QueryView>;
}

/** Route releases: preflight first, independent approvals of the exact dependency set, then live; a rollback never changes a recorded decision. */
export function ReleasesSection() {
  const list = useCellQuery(REL_KEY, (api) => api.routing.releases());
  const [risk, setRisk] = useState("HIGH");
  const create = useCellMutation((api) => api.routing.createRelease({ risk: risk as "LOW" | "HIGH" }), { invalidate: [REL_KEY], success: "Draft created" });
  const approve = useCellMutation((api, v: { id: string; role: string }) => api.routing.approveRelease(v.id, v.role), { invalidate: [REL_KEY], success: "Approved" });
  const publish = useCellMutation((api, id: string) => api.routing.publishRelease(id), { invalidate: [REL_KEY], success: "Published" });
  const rollback = useCellMutation((api, id: string) => api.routing.rollbackRelease(id, "Rolled back by an operator"), { invalidate: [REL_KEY], success: "Rolled back" });
  const [role, setRole] = useState("PRODUCT");
  const columns: Column<RouteRelease>[] = [
    { key: "id", header: "Release", pinned: true, render: (r) => <span className="font-mono text-xs">{r.release_id.slice(0, 8)}</span> },
    { key: "s", header: "State", render: (r) => <StatusBadge state={r.state} kind="Route release" /> },
    { key: "risk", header: "Risk", render: (r) => r.risk.toLowerCase() },
    { key: "ap", header: "Approved by", render: (r) => r.approvals.map((a) => a.role.toLowerCase()).join(", ") || "nobody yet" },
    { key: "at", header: "Recorded", render: (r) => <DateTime value={r.recorded_at} /> },
    {
      key: "act",
      header: "Next",
      align: "end",
      render: (r) => {
        const n = releaseNext(r, null);
        return (
          <div className="flex items-center justify-end gap-2">
            <span className="text-xs text-ink-muted">{n.why}</span>
            {n.approve ? <Button size="xs" variant="secondary" onPress={() => approve.mutate({ id: r.release_id, role })}>Approve as {role.toLowerCase()}</Button> : null}
            {n.publish ? <Button size="xs" onPress={() => publish.mutate(r.release_id)}>Publish</Button> : null}
            {r.state === "LIVE" ? <Button size="xs" variant="secondary" onPress={() => rollback.mutate(r.release_id)}>Roll back</Button> : null}
          </div>
        );
      },
    },
  ];
  return (
    <Card title="Route releases" description="A release pins the exact set of providers it was approved with. If one changes, the approvals no longer apply. People who made a release cannot approve or publish it.">
      <div className="space-y-4">
        <div className="flex flex-wrap items-end gap-3">
          <Select label="Risk" value={risk} onChange={setRisk} options={[{ id: "LOW", label: "Low: product and security" }, { id: "HIGH", label: "High: product, security, privacy and legal" }]} />
          <Button pending={create.isPending} onPress={() => create.mutate(undefined)}>Draft a release</Button>
          <Select label="Sign as" value={role} onChange={setRole} options={["PRODUCT", "SECURITY", "PRIVACY", "LEGAL"].map((x) => ({ id: x, label: x.toLowerCase() }))} />
        </div>
        <p className="text-sm text-ink-muted">Run the simulation first; a release whose required groups lose coverage does not advance.</p>
        <QueryView query={list} loadingRows={3}>
          {(d) => <DataTable caption="Route releases" columns={columns} rows={d.items} rowKey={(r) => r.release_id} />}
        </QueryView>
        {(create.error ?? approve.error ?? publish.error ?? rollback.error) ? <ApiErrorView error={(create.error ?? approve.error ?? publish.error ?? rollback.error)!} /> : null}
      </div>
    </Card>
  );
}

/** The public number, and the provider invoice matched to the attempt ledger. */
export function ClaimsCostSection() {
  const claim = useCellQuery(["admin", "routing", "claim"], (api) => api.routing.claims(), { });
  return (
    <div className="space-y-5">
      <Card title="Public coverage number" description={CLAIM_GUARD}>
        <QueryView query={claim} loadingRows={2}>
          {(c) => (
            <div className="space-y-2">
              <p className="text-xl font-semibold">{c.countries} countries, {c.specimens} document types</p>
              <p className="text-sm text-ink-muted">{c.basis}. As of <DateTime value={c.as_of} />. {c.caveat}</p>
            </div>
          )}
        </QueryView>
      </Card>
      <ReconcileCard />
    </div>
  );
}

function ReconcileCard() {
  const [text, setText] = useState("");
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean).map((l) => l.split(",").map((x) => x.trim()));
  const valid = lines.length > 0 && lines.every((p) => p.length === 4 && /^\d+$/.test(p[2] ?? "") && /^[A-Z]{3}$/.test(p[3] ?? ""));
  const run = useCellMutation((api) => api.routing.reconcile(lines.map((p) => ({ provider_id: p[0] ?? "", external_operation_id: p[1] ?? "", amount_minor: Number(p[2]), currency: p[3] ?? "" }))));
  return (
    <Card title="Provider invoice against the attempt ledger" description="Paste the provider's lines as provider, operation id, amount in minor units, currency. Anything that does not match is held for a person. Nothing is adjusted automatically.">
      <div className="space-y-3">
        <TextField label="Invoice lines" multiline rows={5} mono value={text} onChange={setText} placeholder="provider-a, op-123, 100, EUR" />
        <Button isDisabled={!valid} pending={run.isPending} onPress={() => run.mutate(undefined)}>Match</Button>
        {run.error ? <ApiErrorView error={run.error} /> : null}
        {run.data ? (
          <div className="space-y-1 text-sm">
            <p>{run.data.matched} matched. {run.data.held.length} held. {run.data.attempts_without_vendor_line.length} attempts have no invoice line.</p>
            <ul className="list-disc pl-5">{run.data.held.map((h) => <li key={h.operation + h.reason}>{h.operation}: {h.reason.toLowerCase().replaceAll("_", " ")}</li>)}</ul>
          </div>
        ) : null}
      </div>
    </Card>
  );
}

export const GATE_LIST = Object.entries(GATES);
