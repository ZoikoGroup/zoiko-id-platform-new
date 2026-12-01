"use client";

import type { ApprovalScope, OrgApprovalSummary } from "@zoiko/api-client";
import { Button, EmptyState, LoadingRows, Select, TextField, cn } from "@zoiko/ui";
import { ArrowRight, ClipboardCheck, Filter, History, Inbox, Plus, Send, Settings2, Users, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { Tab, TabList, TabPanel, Tabs } from "react-aria-components";

import { PageHero } from "@/components/page-hero";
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
  const [filtersOpen, setFiltersOpen] = useState(false);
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
              <EmptyState title={hasFilters(filters) ? "Nothing matches these filters" : "Nothing here"}>
                {scope === "review"
                  ? "Requests you can approve appear here. A request you made yourself never does."
                  : scope === "mine"
                    ? "Requests you submit appear here."
                    : "Requests that ended appear here."}
              </EmptyState>
            ) : (
              <ul className="space-y-3" aria-label={TABS.find((t) => t.id === scope)?.label}>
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
            {loadMore.error ? <div className="mt-3"><ApiErrorView error={loadMore.error} title="More requests could not be loaded" /></div> : null}
          </>
        );
      }}
    </QueryView>
  );

  const counts = first.data?.counts;
  const pick = (s: ApprovalScope) => {
    setScope(s);
    setMore(null);
  };
  const activeFilters = Object.values(filters).filter(Boolean).length;
  return (
    <div className="space-y-4">
      <PageHero
        icon={ClipboardCheck}
        title="Approvals"
        description="Sensitive and critical changes need independent people. Nothing changes until an approved request is applied."
        actions={
          <>
            <Button className="min-h-11 w-full px-5 sm:w-auto" icon={<Plus aria-hidden className="size-4" />} onPress={() => setAsking(true)}>
              New request
            </Button>
            <Link
              className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-control border border-border-strong bg-surface px-4 text-sm font-semibold text-ink hover:bg-hover sm:flex-none"
              href={GOVERNANCE_HREF}
            >
              <Users aria-hidden className="size-4" /> Governance
            </Link>
            <Link
              className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-control border border-border-strong bg-surface px-4 text-sm font-semibold text-ink hover:bg-hover sm:flex-none"
              href={setupHref(orgId)}
            >
              <Settings2 aria-hidden className="size-4" /> Organization setup
            </Link>
          </>
        }
      />

      {/* One card per queue, from the server's own counts; each opens its tab. */}
      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-3 sm:gap-4" aria-label="Approval queues">
        {TABS.map((t) => {
          const meta = QUEUE_META[t.id];
          const Icon = meta.icon;
          const on = scope === t.id;
          return (
            <li key={t.id}>
              <button
                type="button"
                aria-pressed={on}
                onClick={() => pick(t.id)}
                className={cn(
                  "flex h-full w-full items-center gap-3 rounded-xl border bg-surface p-3.5 text-start shadow-card outline-none transition-shadow hover:shadow-pop focus-visible:ring-2 focus-visible:ring-brand-500 sm:p-4",
                  on ? "border-brand-500 ring-1 ring-brand-500" : "border-border",
                )}
              >
                <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-600">
                  <Icon aria-hidden className="size-4" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm text-ink-muted">{t.label}</span>
                  <span className="tabular block font-display text-2xl font-bold text-ink">
                    {counts ? counts[t.id] : <span className="inline-block h-8 w-10 animate-pulse rounded bg-sunken align-middle" />}
                  </span>
                  <span className="block text-xs text-ink-muted">{meta.note}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_20rem] xl:grid-cols-[minmax(0,1fr)_22rem]">
        <section className="min-w-0 rounded-xl border border-border bg-surface shadow-card">
          <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 pt-4 sm:px-5">
            <Tabs selectedKey={scope} onSelectionChange={(k) => pick(k as ApprovalScope)} className="min-w-0 max-w-full">
              <TabList aria-label="Approval requests" className="-mb-px flex gap-1 overflow-x-auto">
                {TABS.map((t) => (
                  <Tab
                    key={t.id}
                    id={t.id}
                    className="min-h-10 cursor-default whitespace-nowrap border-b-2 border-transparent px-3 pb-2.5 pt-1 text-sm font-medium text-ink-muted outline-none hover:text-ink selected:border-brand-600 selected:font-semibold selected:text-brand-600 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-500"
                  >
                    {tabLabel(t, counts)}
                  </Tab>
                ))}
              </TabList>
              {TABS.map((t) => (
                <TabPanel key={t.id} id={t.id} className="hidden" />
              ))}
            </Tabs>
            <button
              type="button"
              aria-expanded={filtersOpen}
              onClick={() => setFiltersOpen((o) => !o)}
              className="mb-3 inline-flex min-h-11 items-center gap-2 rounded-control border border-border bg-surface px-3.5 text-sm font-medium text-ink outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-brand-500"
            >
              <Filter aria-hidden className="size-4" /> Filters
              {activeFilters ? <span className="tabular rounded-full bg-brand-600 px-1.5 text-2xs font-semibold text-on-brand">{activeFilters}</span> : null}
            </button>
          </header>

          {filtersOpen ? (
            <form
              className="grid gap-3 border-b border-border bg-canvas px-4 py-4 sm:grid-cols-2 sm:px-5 xl:grid-cols-4"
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
              <div className="flex flex-wrap gap-2 sm:col-span-2 xl:col-span-4">
                <Button type="submit" className="min-h-11 flex-1 sm:flex-none">
                  Apply filters
                </Button>
                <Button
                  variant="secondary"
                  className="min-h-11 flex-1 sm:flex-none"
                  isDisabled={!hasFilters(draft) && !hasFilters(filters)}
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
          ) : null}

          <div className="p-4 sm:p-5">{body}</div>
        </section>

        <aside className="space-y-4">
          <section className="rounded-xl border border-border bg-surface p-5 shadow-card">
            <h2 className="font-display text-lg font-bold text-ink">How approvals work</h2>
            <ol className="mt-4 space-y-4">
              {RULES.map((r, i) => (
                <li key={r.title} className="flex gap-3">
                  <span className="tabular w-7 shrink-0 pt-0.5 text-sm font-bold text-brand-600">{String(i + 1).padStart(2, "0")}</span>
                  <span className="min-w-0">
                    <span className="block font-semibold text-ink">{r.title}</span>
                    <span className="block text-sm text-ink-muted">{r.body}</span>
                  </span>
                </li>
              ))}
            </ol>
          </section>
          <section className="rounded-xl border border-border bg-surface p-5 shadow-card">
            <h2 className="font-semibold text-ink">Not enough independent approvers?</h2>
            <p className="mt-1 text-sm text-ink-muted">A request that cannot be approved by enough independent people waits. It is never waived or simulated.</p>
            <Link className="mt-3 inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-brand-600 hover:underline" href={GOVERNANCE_HREF}>
              Appoint reviewers <ArrowRight aria-hidden className="size-4" />
            </Link>
          </section>
        </aside>
      </div>

      <NewRequestDialog orgId={orgId} isOpen={asking} onOpenChange={setAsking} initialActionId={wanted} />
    </div>
  );
}

/** What each queue holds, under its count. */
const QUEUE_META: Record<ApprovalScope, { icon: LucideIcon; note: string }> = {
  review: { icon: Inbox, note: "Waiting for your decision" },
  mine: { icon: Send, note: "Requests you submitted" },
  history: { icon: History, note: "Approved, rejected or expired" },
};

/** The approval rules this page enforces, in the words the page already uses (WF-13C-02). */
const RULES: { title: string; body: string }[] = [
  { title: "Sensitive (A1)", body: "Needs one independent person to approve." },
  { title: "Critical (A2)", body: "Needs two people other than the one who asked." },
  { title: "Never your own", body: "A request you made yourself never appears in your review queue." },
  { title: "Applied, not just approved", body: "Nothing changes until an approved request is applied." },
];
