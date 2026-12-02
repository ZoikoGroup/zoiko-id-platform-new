"use client";

import type { ApprovalScope, OrgApprovalSummary } from "@zoiko/api-client";
import { Button, EmptyState, LoadingRows, Select, TextField } from "@zoiko/ui";
import { ClipboardCheck } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { Tab, TabList, TabPanel, Tabs as AriaTabs } from "react-aria-components";

import { ApiErrorView, QueryView, useCellMutation, useCellQuery } from "@/lib/cell";

import {
  GOVERNANCE_HREF,
  RISK_OPTIONS,
  STATE_FILTER_OPTIONS,
  TABS,
  countsAnnouncement,
  hasFilters,
  inboxQuery,
  noFilters,
  setupHref,
  tabLabel,
  type InboxFilters,
} from "./logic";
import { NewRequestDialog } from "./new-request";
import { RequestCard } from "./parts";
import { useOrgId } from "./shared";

const APPROVAL_RULES = [
  { num: "01", title: "Sensitive changes (A1)", detail: "Require one independent approver other than the requester." },
  { num: "02", title: "Critical changes (A2)", detail: "Require two independent approvers before execution." },
  { num: "03", title: "Independence enforced", detail: "A requester can never vote on their own request." },
  { num: "04", title: "Passkey verification", detail: "Every Approve or Reject vote requires fresh passkey step-up." },
  { num: "05", title: "Explicit apply step", detail: "Nothing changes until an approved request is applied." },
] as const;

/** WF-13C-02: what this person may review, what they submitted, and what ended. Built from object-level authorization on the server,
 * so a filter or a count can show nothing the person could not open. */
export function InboxPage({ orgParam }: { orgParam: string }) {
  const { orgId, loading, error } = useOrgId(orgParam);
  const [scope, setScope] = useState<ApprovalScope>("review");
  const [draft, setDraft] = useState<InboxFilters>(noFilters);
  const [filters, setFilters] = useState<InboxFilters>(noFilters);
  const [more, setMore] = useState<{ key: string; items: OrgApprovalSummary[]; cursor: string | null } | null>(null);
  const wanted = useSearchParams().get("new") ?? undefined; // e.g. ?new=privileged-role-grant-or-elevation, from the Team page
  const [asking, setAsking] = useState(Boolean(wanted));
  const key = `${scope}|${JSON.stringify(filters)}`;

  const first = useCellQuery(["org-approvals", orgId, key], (api) => api.org.approvals(orgId as string, inboxQuery(scope, filters)), {
    enabled: Boolean(orgId),
    refetchInterval: 20_000,
  });
  const loadMore = useCellMutation((api, cursor: string) => api.org.approvals(orgId as string, inboxQuery(scope, filters, cursor)), {
    onSuccess: (page) => setMore((m) => ({ key, items: [...(m?.key === key ? m.items : []), ...page.items], cursor: page.next_cursor })),
  });

  if (!orgId) {
    if (loading) return <LoadingRows rows={4} />;
    return error ? <ApiErrorView error={error} /> : <EmptyState title="No organization">Sign in to an organization to see its approvals.</EmptyState>;
  }

  const extra = more?.key === key ? more : null;
  const counts = first.data?.counts;
  const activeTab = TABS.find((t) => t.id === scope);
  const activeTabLabel = activeTab?.label ?? scope;
  const filtersActive = hasFilters(filters);

  const emptyMessage =
    scope === "review"
      ? "Requests you can approve appear here. A request you made yourself never does."
      : scope === "mine"
        ? "Requests you submit appear here."
        : "Requests that ended appear here.";

  const body = (
    <QueryView query={first}>
      {(d) => {
        const items = [...d.items, ...(extra?.items ?? [])];
        const cursor = extra ? extra.cursor : d.next_cursor;
        return (
          <>
            <p role="status" aria-live="polite" className="sr-only">
              {countsAnnouncement(d.counts, scope, items.length)}
            </p>
            {items.length === 0 ? (
              <div className="rounded-xl border border-border bg-canvas/70 px-5 py-10 text-center">
                <span className="mx-auto flex size-12 items-center justify-center rounded-xl bg-[#EFF6FF] text-[#2563EB] dark:bg-brand-50 dark:text-brand-500">
                  <ClipboardCheck aria-hidden className="size-5" />
                </span>
                <h3 className="mt-4 font-serif text-lg font-bold text-ink">
                  {filtersActive ? "Nothing matches these filters" : "No requests in this queue"}
                </h3>
                <p className="mx-auto mt-1.5 max-w-md text-sm text-ink-muted">{emptyMessage}</p>
              </div>
            ) : (
              <ul className="space-y-3" aria-label={activeTabLabel}>
                {items.map((r) => (
                  <RequestCard key={r.request_id} orgId={orgId} r={r} />
                ))}
              </ul>
            )}
            {cursor ? (
              <div className="mt-4">
                <Button variant="secondary" className="min-h-11" pending={loadMore.isPending} onPress={() => loadMore.mutate(cursor)}>
                  Load more
                </Button>
              </div>
            ) : null}
            {loadMore.error ? (
              <div className="mt-3">
                <ApiErrorView error={loadMore.error} title="More requests could not be loaded" />
              </div>
            ) : null}
          </>
        );
      }}
    </QueryView>
  );

  const filterCard = (
    <section className="rounded-2xl border border-border/90 bg-surface p-5 shadow-[0_2px_8px_rgba(7,20,38,0.05)]">
      <h2 className="mb-4 font-serif text-base font-bold text-ink">Filter</h2>
      <form
        className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"
        onSubmit={(e) => {
          e.preventDefault();
          setFilters(draft);
          setMore(null);
        }}
      >
        <Select label="Level" value={draft.risk} onChange={(v) => setDraft((f) => ({ ...f, risk: v }))} options={RISK_OPTIONS} />
        <Select label="State" value={draft.state} onChange={(v) => setDraft((f) => ({ ...f, state: v }))} options={STATE_FILTER_OPTIONS} />
        <TextField label="Created since" type="date" value={draft.from} onChange={(v) => setDraft((f) => ({ ...f, from: v }))} inputClassName="min-h-11" />
        <TextField label="Request id" value={draft.q} onChange={(v) => setDraft((f) => ({ ...f, q: v }))} mono inputClassName="min-h-11" description="The start of a request id." />
        <div className="flex flex-wrap gap-2 sm:col-span-2 lg:col-span-4">
          <Button type="submit" className="min-h-11">
            Apply filters
          </Button>
          <Button
            variant="secondary"
            className="min-h-11"
            isDisabled={!hasFilters(draft) && !filtersActive}
            onPress={() => {
              setDraft(noFilters);
              setFilters(noFilters);
              setMore(null);
            }}
          >
            Clear
          </Button>
        </div>
      </form>
    </section>
  );

  return (
    <div className="space-y-5">
      <ApprovalsHeroHeader
        orgId={orgId}
        onNewRequest={() => setAsking(true)}
      />

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <SummaryKpi title="To review" value={counts ? String(counts.review) : "…"} note="Requests awaiting your decision" />
        <SummaryKpi title="Submitted by me" value={counts ? String(counts.mine) : "…"} note="Requests you created" />
        <SummaryKpi title="History" value={counts ? String(counts.history) : "…"} note="Completed, denied, or closed" />
        <SummaryKpi
          title="Active view"
          value={activeTabLabel}
          note={filtersActive ? "Filtered results active" : "Showing all authorized items"}
        />
      </div>

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]">
        <div className="min-w-0 space-y-5">
          <AriaTabs
            selectedKey={scope}
            onSelectionChange={(id) => {
              setScope(String(id) as ApprovalScope);
              setMore(null);
            }}
          >
            <TabList
              aria-label="Approval requests"
              className="mb-5 flex flex-nowrap items-center gap-1 overflow-x-auto rounded-xl border border-border/70 bg-[#F1F5F9] p-1.5 dark:bg-sunken"
            >
              {TABS.map((t) => (
                <Tab
                  key={t.id}
                  id={t.id}
                  className="flex shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg px-4 py-2 text-sm font-medium text-ink-muted outline-none transition-all hover:text-ink focus-visible:ring-2 focus-visible:ring-[#2563EB] selected:bg-surface selected:font-semibold selected:text-[#2563EB] selected:shadow-[0_1px_2px_rgba(15,23,42,0.08)] selected:ring-1 selected:ring-border/70 dark:selected:text-brand-500"
                >
                  {tabLabel(t, counts)}
                </Tab>
              ))}
            </TabList>

            {TABS.map((t) => (
              <TabPanel key={t.id} id={t.id} className="space-y-5 outline-none">
                {filterCard}
                <section className="rounded-2xl border border-border/90 bg-surface p-5 shadow-[0_2px_8px_rgba(7,20,38,0.05)]">
                  <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
                    <div>
                      <h2 className="font-serif text-xl font-bold text-ink">{t.label}</h2>
                      <p className="mt-0.5 text-sm text-ink-muted">{emptyMessage}</p>
                    </div>
                    {counts ? (
                      <span className="text-xs font-medium text-ink-subtle">{counts[t.id]} total</span>
                    ) : null}
                  </div>
                  {scope === t.id ? body : null}
                </section>
              </TabPanel>
            ))}
          </AriaTabs>
        </div>

        <aside className="min-w-0 rounded-2xl border border-border/90 bg-surface p-5 shadow-[0_2px_8px_rgba(7,20,38,0.05)]">
          <h2 className="font-serif text-xl font-bold text-ink">How approvals work</h2>
          <p className="mt-1 text-sm text-ink-muted">Enforced by the server for every governed request</p>
          <ol className="mt-5 space-y-4">
            {APPROVAL_RULES.map((rule) => (
              <li key={rule.num} className="space-y-0.5">
                <div className="flex items-baseline gap-2.5">
                  <span className="font-mono text-sm font-bold text-[#2563EB] dark:text-brand-500">{rule.num}</span>
                  <span className="text-base font-bold text-ink">{rule.title}</span>
                </div>
                <p className="ps-7 text-sm text-ink-muted">{rule.detail}</p>
              </li>
            ))}
          </ol>
          <div className="mt-6 flex flex-wrap gap-4 border-t border-border/70 pt-4 text-sm">
            <Link className="inline-flex min-h-11 items-center font-medium text-brand-700 underline-offset-2 hover:underline dark:text-brand-500" href={GOVERNANCE_HREF}>
              Governance and reviewers
            </Link>
            <Link className="inline-flex min-h-11 items-center font-medium text-brand-700 underline-offset-2 hover:underline dark:text-brand-500" href={setupHref(orgId)}>
              Organization setup
            </Link>
          </div>
        </aside>
      </div>

      <NewRequestDialog orgId={orgId} isOpen={asking} onOpenChange={setAsking} initialActionId={wanted} />
    </div>
  );
}

function ApprovalsHeroHeader({
  orgId,
  onNewRequest,
}: {
  orgId: string;
  onNewRequest: () => void;
}) {
  return (
    <header className="relative overflow-hidden rounded-2xl border border-border/80 bg-surface px-5 py-5 shadow-[0_1px_3px_rgba(15,23,42,0.04)] sm:px-8">
      <svg
        aria-hidden="true"
        viewBox="0 0 560 160"
        preserveAspectRatio="none"
        className="pointer-events-none absolute inset-y-0 end-0 h-full w-72 sm:w-[26rem] lg:w-[32rem]"
      >
        <defs>
          <linearGradient id="zid-approvals-ribbon-a" x1="0%" y1="100%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#38BDF8" stopOpacity="0" />
            <stop offset="55%" stopColor="#38BDF8" stopOpacity="0.16" />
            <stop offset="100%" stopColor="#2563EB" stopOpacity="0.45" />
          </linearGradient>
          <linearGradient id="zid-approvals-ribbon-b" x1="10%" y1="100%" x2="100%" y2="10%">
            <stop offset="0%" stopColor="#22D3EE" stopOpacity="0" />
            <stop offset="60%" stopColor="#06B6D4" stopOpacity="0.22" />
            <stop offset="100%" stopColor="#3B82F6" stopOpacity="0.55" />
          </linearGradient>
        </defs>
        <path d="M40 160 C 170 155, 340 120, 560 12 L 560 160 Z" fill="url(#zid-approvals-ribbon-a)" />
        <path
          d="M120 160 C 260 142, 405 104, 560 28 L 560 66 C 415 124, 285 152, 165 160 Z"
          fill="url(#zid-approvals-ribbon-b)"
        />
        <path d="M90 158 C 235 148, 395 106, 560 18" fill="none" stroke="#60A5FA" strokeOpacity="0.35" strokeWidth="1.5" />
      </svg>
      <div className="relative z-10 flex flex-wrap items-start justify-between gap-4">
        <div className="flex min-w-0 items-start gap-4">
          <span className="mt-0.5 flex size-11 shrink-0 items-center justify-center rounded-2xl border border-[#DBEAFE] bg-white text-[#2563EB] shadow-[0_2px_8px_rgba(37,99,235,0.10)] dark:border-brand-200/40 dark:bg-raised dark:text-brand-500">
            <ClipboardCheck aria-hidden className="size-5" />
          </span>
          <div className="min-w-0 max-w-2xl">
            <h1 className="font-display text-[1.25rem] font-bold leading-tight tracking-tight text-ink sm:text-[1.5rem]">
              Approvals
            </h1>
            <p className="mt-1 text-sm leading-relaxed text-ink-muted">
              Sensitive and critical changes need independent people. A critical change needs two people other than the one who asked. Nothing changes until an approved request is applied.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <Button className="min-h-11" onPress={onNewRequest}>
            New request
          </Button>
          <Link
            className="inline-flex min-h-11 items-center rounded-lg border border-border bg-surface/95 px-3.5 py-2 font-medium text-brand-700 shadow-xs transition-colors hover:bg-hover focus-visible:ring-2 focus-visible:ring-brand-500 dark:text-brand-500"
            href={GOVERNANCE_HREF}
          >
            Governance and reviewers
          </Link>
          <Link
            className="inline-flex min-h-11 items-center rounded-lg border border-border bg-surface/95 px-3.5 py-2 font-medium text-brand-700 shadow-xs transition-colors hover:bg-hover focus-visible:ring-2 focus-visible:ring-brand-500 dark:text-brand-500"
            href={setupHref(orgId)}
          >
            Organization setup
          </Link>
        </div>
      </div>
    </header>
  );
}

function SummaryKpi({ title, value, note }: { title: string; value: string; note: string }) {
  return (
    <div className="rounded-2xl border border-border/90 bg-surface px-5 py-4 shadow-[0_2px_8px_rgba(7,20,38,0.05)]">
      <div className="text-sm font-bold text-ink-muted">{title}</div>
      <div className="mt-2 font-serif text-xl font-bold leading-tight text-[#2563EB] dark:text-brand-500">{value}</div>
      <p className="mt-1.5 text-xs text-ink-subtle">{note}</p>
    </div>
  );
}
