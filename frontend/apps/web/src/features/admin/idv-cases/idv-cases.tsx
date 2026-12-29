"use client";

import { ApiError, type IdvCase, type IdvDecision } from "@zoiko/api-client";
import { AccessUnavailable, Badge, Banner, Button, Card, DataTable, DateTime, EmptyState, LoadingRows, PageHeader, type Column } from "@zoiko/ui";
import { CheckCircle2, Download, FileText, Info, Search, TriangleAlert, UserSearch } from "lucide-react";
import { useState } from "react";

import { ApiErrorView, useCellMutation, useCellQuery } from "@/lib/cell";

import { CasePhotos } from "./case-photos";
import { canReview, claimText, DECISION, explainReason, IDV_KEY, problemText, SIGNAL_LABEL, signalWords } from "./logic";
import { ReviewerPanel } from "./reviewer-panel";
import { ReviewQueue } from "./review-queue";

function Failed({ error }: { error: unknown }) {
  if (error instanceof ApiError && error.status === 403 && !error.isStepUpRequired && !error.isApprovalRequired) {
    const text = problemText(String(error.code ?? ""));
    if (text !== String(error.code ?? "")) return <Banner tone="danger" title="Not allowed">{text}</Banner>;
    return <EmptyState title="Withheld for your role">Your role does not include this. Nothing was changed.</EmptyState>;
  }
  if (error instanceof ApiError && error.status === 404) return <AccessUnavailable correlationId={error.correlationId} />;
  if (error instanceof ApiError && [409, 422].includes(error.status)) return <Banner tone="danger" title="This could not be done">{problemText(String(error.code ?? ""))}</Banner>;
  return <ApiErrorView error={error} />;
}

function Detail({ c }: { c: IdvCase }) {
  const review = useCellMutation((api, id: string) => api.idv.review(id), { invalidate: [IDV_KEY], success: "Your signature is recorded" });
  return (
    <div className="space-y-3 text-sm">
      <p>{DECISION[c.decision].meaning}</p>
      <ul className="list-disc pl-5">
        {c.reasons.map((r) => (
          <li key={r}>{explainReason(r)}</li>
        ))}
      </ul>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-3">
        {Object.entries(c.signals).map(([k, v]) => (
          <div key={k}>
            <dt className="text-xs text-ink-subtle">{SIGNAL_LABEL[k] ?? k}</dt>
            <dd>{signalWords(v)}</dd>
          </div>
        ))}
      </dl>
      {c.assertions.length ? (
        <p>
          <strong>What may be said:</strong> {c.assertions.map(claimText).join("; ")}.
        </p>
      ) : (
        <p>No claim may be made from this case yet.</p>
      )}
      <p className="text-ink-subtle">
        Decided under the market's rules {c.policy_version} (digest {c.policy_hash.slice(0, 15)}…).
      </p>
      <CasePhotos key={c.case_id} caseId={c.case_id} />
      {canReview(c) ? (
        <>
          <ReviewerPanel caseId={c.case_id} />
          <Button pending={review.isPending} onPress={() => review.mutate(c.case_id)}>
            Sign as a reviewer ({c.reviewers} so far)
          </Button>
          {review.error ? <Failed error={review.error} /> : null}
        </>
      ) : null}
    </div>
  );
}

const label = (s: string) => s.toLowerCase().replace(/_/g, " ");
const routeText = (r: IdvCase) => `${r.market} · ${r.route === "CHIP" ? "chip" : label(r.route)}`;

type Filter = "ALL" | IdvDecision;
const FILTERS: { id: Filter; label: string }[] = [
  { id: "ALL", label: "All" },
  { id: "REVIEW_REQUIRED", label: "Needs review" },
  { id: "INDETERMINATE", label: "Awaiting evidence" },
  { id: "APPROVED", label: "Approved" },
  { id: "REJECTED", label: "Rejected" },
  { id: "ABANDONED", label: "Abandoned" },
];

const RULES: { icon: typeof CheckCircle2; warn?: boolean; title: string; text: string }[] = [
  { icon: CheckCircle2, title: "No default sensitive fields", text: "No photographs, full names, ID numbers or biometric data in the table. A photograph opens only with a reason, and every look is logged." },
  { icon: CheckCircle2, title: "Status is never colour alone", text: "Every decision uses text as well as a colour, and missing evidence is never read as a pass." },
  { icon: TriangleAlert, warn: true, title: "Reviews need two different people", text: "A case people decide needs two independent reviewers. You cannot review your own case, and there is no bulk approval." },
];

/** Downloads what the table shows (ids, market, route, decision, dates), never evidence or photographs. */
function exportCases(rows: IdvCase[]) {
  const body = rows.map((r) => ({ case_id: r.case_id, market: r.market, route: r.route, state: r.state, decision: r.decision, reviewers: r.reviewers, created_at: r.created_at, updated_at: r.updated_at }));
  const url = URL.createObjectURL(new Blob([JSON.stringify(body, null, 2)], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = "verification-cases.json";
  a.click();
  URL.revokeObjectURL(url);
}

type Tab = "queue" | "workspace";

export function IdvCasesPage() {
  const q = useCellQuery(IDV_KEY, (api) => api.idv.cases());
  const [tab, setTab] = useState<Tab>("queue");
  const [filter, setFilter] = useState<Filter>("ALL");
  const [search, setSearch] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);

  const all = q.data?.items ?? [];
  const term = search.trim().toLowerCase();
  const rows = all.filter((c) => (filter === "ALL" || c.decision === filter) && (!term || c.case_id.toLowerCase().includes(term) || routeText(c).toLowerCase().includes(term)));
  const countOf = (f: Filter) => (f === "ALL" ? all.length : all.filter((c) => c.decision === f).length);
  const opened = all.find((c) => c.case_id === openId) ?? null;

  const columns: Column<IdvCase>[] = [
    {
      key: "c",
      header: "Case / market",
      pinned: true,
      render: (r) => (
        <span className="inline-flex flex-col">
          <span className="font-mono text-sm font-semibold text-brand-700">{r.case_id.slice(0, 8)}</span>
          <span className="text-xs text-ink-subtle">{routeText(r)}</span>
        </span>
      ),
      sortValue: (r) => r.case_id,
    },
    { key: "d", header: "Decision", render: (r) => <Badge tone={DECISION[r.decision].tone}>{label(r.decision)}</Badge>, sortValue: (r) => r.decision },
    { key: "r", header: "Reviewers", align: "end", render: (r) => r.reviewers, sortValue: (r) => r.reviewers },
    { key: "u", header: "Updated", render: (r) => <DateTime value={r.updated_at} />, sortValue: (r) => r.updated_at },
    {
      key: "x",
      header: "Action",
      align: "end",
      render: (r) => (
        <Button
          size="xs"
          variant="secondary"
          onPress={() => {
            setOpenId(r.case_id);
            setTab("workspace");
          }}
        >
          Open
        </Button>
      ),
    },
  ];

  return (
    <div className="space-y-4">
      <PageHeader icon={FileText} title="Verification Cases" description="One case workspace for review, evidence and independent decisions." />
      <Banner tone="info" title="A verification result is not an onboarding decision">
        It is not a business onboarding decision, nor a grant of legal authority. Each case keeps its evidence as separate signals, and a chip that was read is not a verified chip.
      </Banner>
      <nav aria-label="Case sections" className="flex max-w-full gap-0.5 overflow-x-auto rounded-control border border-border bg-surface p-0.5 text-sm sm:inline-flex">
        {(["queue", "workspace"] as const).map((t) => (
          <button
            key={t}
            type="button"
            aria-current={tab === t ? "page" : undefined}
            onClick={() => setTab(t)}
            className="whitespace-nowrap rounded-[6px] px-3 py-1.5 text-ink-muted outline-none hover:text-ink focus-visible:ring-2 focus-visible:ring-brand-500 aria-[current]:bg-canvas aria-[current]:font-semibold aria-[current]:text-brand-700 aria-[current]:shadow-card"
          >
            {t === "queue" ? "Queue" : "Case workspace"}
          </button>
        ))}
      </nav>

      {q.isPending && q.fetchStatus !== "idle" ? <LoadingRows rows={4} /> : null}
      {q.isError ? <Failed error={q.error} /> : null}

      {tab === "queue" ? (
        <>
          <ReviewQueue />
          <Card
            padded={false}
            icon={UserSearch}
            title="Case queue"
            description="Tenant-scoped, permission-filtered. Counts are the cases your role may see."
            actions={
              <Button size="sm" variant="secondary" icon={<Download aria-hidden className="size-4" />} isDisabled={!all.length} onPress={() => exportCases(all)}>
                Export
              </Button>
            }
          >
            <div className="flex gap-2 overflow-x-auto px-3 pt-3 sm:flex-wrap sm:px-4 sm:pt-4" role="group" aria-label="Filter cases">
              {FILTERS.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  aria-pressed={filter === f.id}
                  onClick={() => setFilter(f.id)}
                  className="whitespace-nowrap rounded-full border border-border bg-surface px-3 py-1.5 text-sm text-ink outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-brand-500 aria-pressed:border-ink aria-pressed:bg-ink aria-pressed:font-semibold aria-pressed:text-canvas"
                >
                  {f.label} <span className="tabular opacity-70">{countOf(f.id)}</span>
                </button>
              ))}
            </div>
            <div className="p-3 sm:p-4">
              <label className="relative block">
                <span className="sr-only">Search by case or market</span>
                <Search aria-hidden className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-ink-subtle" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search by case / market"
                  className="h-9 w-full rounded-control border border-border bg-surface ps-9 pe-3 text-sm text-ink outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
                />
              </label>
            </div>
            <DataTable<IdvCase>
              caption="Verification cases"
              columns={columns}
              rows={rows}
              rowKey={(r) => r.case_id}
              empty={all.length ? "No case matches this filter." : "No verification cases yet."}
            />
            <p className="border-t border-border px-3 py-2.5 text-xs text-ink-subtle sm:px-4">
              {rows.length} of {all.length} {all.length === 1 ? "case" : "cases"}
            </p>
          </Card>
          <Card icon={Info} title="Queue rules" description="How this queue behaves.">
            <ul className="divide-y divide-border">
              {RULES.map((r) => (
                <li key={r.title} className="flex items-start gap-3 py-3 first:pt-0 last:pb-0">
                  <span className={`mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full text-white ${r.warn ? "bg-warn-solid" : "bg-ok-solid"}`}>
                    <r.icon aria-hidden className="size-4" strokeWidth={2.5} />
                  </span>
                  <span>
                    <span className="block text-sm font-semibold text-ink">{r.title}</span>
                    <span className="block text-sm text-ink-muted">{r.text}</span>
                  </span>
                </li>
              ))}
            </ul>
          </Card>
        </>
      ) : opened ? (
        <Card
          icon={FileText}
          title={`Case ${opened.case_id.slice(0, 8)}`}
          description={routeText(opened)}
          actions={<Badge tone={DECISION[opened.decision].tone}>{label(opened.decision)}</Badge>}
        >
          <Detail c={opened} />
        </Card>
      ) : (
        <Card>
          <EmptyState icon={Info} title="No case open" compact>
            Choose Open on a case in the queue to see its evidence, reasons and what may be said.
          </EmptyState>
        </Card>
      )}
    </div>
  );
}
