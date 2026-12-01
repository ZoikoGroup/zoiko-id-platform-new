"use client";

import type { UseQueryResult } from "@tanstack/react-query";
import type { AppStatus, IntegrationApplication, Items, OAuthClientRecord } from "@zoiko/api-client";
import { ActionMenu, ButtonLink, EmptyState, LoadingRows, cn } from "@zoiko/ui";
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  Code2,
  Copy,
  Check,
  Filter,
  KeyRound,
  Layers,
  LayoutGrid,
  MoreHorizontal,
  Plus,
  Search,
  ShieldCheck,
  ShieldHalf,
  SquareCheckBig,
  X,
  type LucideIcon,
} from "lucide-react";
import { useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { Button as AriaButton, Dialog, Modal, ModalOverlay, Tab, TabList, TabPanel, Tabs } from "react-aria-components";

import { ApiErrorView, QueryView, useCellMutation, useCellQuery } from "@/lib/cell";

import {
  ENV_LABEL,
  STATUS_LABEL,
  appChecks,
  appKind,
  clientKind,
  clientName,
  clientRuns,
  configurationHealth,
  enforcementPoints,
  grantLabels,
  isLoopback,
  securityFindings,
  shortId,
  when,
  type TabId,
} from "./app-registry";
import { ConnectGuide } from "./connect-guide";
import { CLIENTS_KEY, CreateClient } from "./oauth-clients";
import { RegisterApp } from "./register-app";
import { GATES_KEY } from "./shared";

export const APPS_KEY = ["integration", "applications"];

/** The next lifecycle moves offered for an application (integration domain APP_TRANSITIONS). */
const NEXT: Partial<Record<AppStatus, { to: AppStatus; label: string }[]>> = {
  DRAFT: [{ to: "TESTING", label: "Start testing" }],
  TESTING: [
    { to: "ACTIVE", label: "Activate" },
    { to: "DRAFT", label: "Back to draft" },
  ],
  ACTIVE: [{ to: "SUSPENDED", label: "Suspend" }],
  SUSPENDED: [{ to: "ACTIVE", label: "Resume" }],
};

const TABS: { id: TabId; label: string }[] = [
  { id: "overview", label: "Overview" },
  { id: "applications", label: "Applications" },
  { id: "oauth", label: "OAuth Clients" },
  { id: "enforcement", label: "Enforcement Points" },
  { id: "scopes", label: "Scopes & Policies" },
  { id: "credentials", label: "Credentials" },
  { id: "test", label: "Test & Validate" },
];

/** Applications & OAuth clients (OVERLAY-001 §14): what is connected, how it signs in, and whether it is configured well. */
export function ApplicationsPage() {
  const apps = useCellQuery(APPS_KEY, (api) => api.integration.applications());
  const clients = useCellQuery(CLIENTS_KEY, (api) => api.integration.oauthClients());
  const [tab, setTab] = useState<TabId>("overview");
  const [adding, setAdding] = useState<null | "app" | "client">(null);
  const [selectedId, setSelectedId] = useState<string | null | undefined>(undefined);
  const move = useCellMutation((api, v: { id: string; to: AppStatus }) => api.integration.moveApplication(v.id, v.to), {
    invalidate: [APPS_KEY, GATES_KEY],
    success: (a) => `${a.name}: ${a.status.toLowerCase()}`,
  });
  const retire = useCellMutation((api, id: string) => api.integration.retireOauthClient(id), {
    invalidate: [CLIENTS_KEY, APPS_KEY],
    success: "Client retired",
  });

  const appItems = apps.data?.items ?? [];
  const clientItems = clients.data?.items ?? [];
  const wide = useWide();
  // Wide screens: the details panel sits beside the tables and shows the first application until the person picks
  // (closing keeps it closed). Phones and tablets: it slides in only when an application is tapped.
  const picked = typeof selectedId === "string" ? appItems.find((a) => a.application_id === selectedId) : undefined;
  const selected = wide ? (selectedId === null ? undefined : (picked ?? (selectedId === undefined ? appItems[0] : undefined))) : picked;
  const panelTab = tab === "overview" || tab === "applications";
  const closePanel = () => setSelectedId(wide ? null : undefined);

  const onMove = (id: string, to: AppStatus) => move.mutate({ id, to });

  return (
    <div className="-mx-4 -mt-6 sm:-mx-6">
      {/* Header band: title, actions and the page tabs (design: light wash fading to blue at the end). */}
      <div className="border-b border-border bg-gradient-to-br from-surface via-surface to-brand-50 px-4 pt-5 sm:px-6 lg:pt-8">
        <div className="flex flex-wrap items-start gap-4 sm:gap-5">
          <div className="flex size-12 shrink-0 items-center justify-center rounded-2xl border border-border bg-surface shadow-card sm:size-16">
            <Layers aria-hidden className="size-6 text-brand-600 sm:size-8" />
          </div>
          <div className="min-w-0 basis-full sm:basis-auto sm:flex-1">
            <h1 className="font-display text-[1.75rem] font-bold leading-tight tracking-tight text-ink sm:text-[2.5rem]">Applications &amp; OAuth Clients</h1>
            <p className="mt-1 max-w-3xl text-[0.95rem] text-ink-muted sm:text-lg">
              Manage your applications, OAuth clients, enforcement points (AUTHZEN) and access to Zoiko iD.
            </p>
          </div>
          <div className="grid w-full grid-cols-2 gap-3 sm:flex sm:w-auto sm:flex-wrap sm:items-center">
            <ButtonLink href="/admin/developers" variant="secondary" className="h-11 justify-center bg-surface px-3 text-sm sm:px-4 sm:text-[0.95rem]">
              <BookOpen aria-hidden className="size-4.5" /> Developer Docs
            </ButtonLink>
            <div className="flex h-11 overflow-hidden rounded-control bg-brand-600 text-on-brand shadow-sm">
              <button
                type="button"
                onClick={() => setAdding("app")}
                className="flex flex-1 items-center justify-center gap-2 whitespace-nowrap px-3 text-sm font-semibold outline-none sm:px-4 sm:text-[0.95rem] hover:bg-brand-700 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white"
              >
                <Plus aria-hidden className="size-4.5" /> Add Application
              </button>
              <ActionMenu
                label="More ways to add"
                onAction={(id) => setAdding(id === "client" ? "client" : "app")}
                items={[
                  { id: "app", label: "Add application", icon: <Layers aria-hidden className="size-4" /> },
                  { id: "client", label: "Create OAuth client", icon: <KeyRound aria-hidden className="size-4" /> },
                ]}
                trigger={
                  <AriaButton
                    aria-label="More ways to add"
                    className="flex items-center border-s border-white/25 px-2.5 outline-none hover:bg-brand-700 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white"
                  >
                    <ChevronDown aria-hidden className="size-4.5" />
                  </AriaButton>
                }
              />
            </div>
          </div>
        </div>
        <PageTabs tab={tab} onChange={setTab} />
      </div>

      {move.error ? (
        <div className="px-4 pt-4 sm:px-6">
          <ApiErrorView error={move.error} title="The application was not moved" />
        </div>
      ) : null}
      {retire.error ? (
        <div className="px-4 pt-4 sm:px-6">
          <ApiErrorView error={retire.error} title="The client was not retired" />
        </div>
      ) : null}

      <div className={cn("grid grid-cols-1", wide && panelTab && selected && "grid-cols-[minmax(0,1fr)_22rem]")}>
        <div className="min-w-0 space-y-5 px-4 py-5 sm:space-y-6 sm:px-6 sm:py-6">
          {tab === "overview" ? (
            <>
              <StatCards apps={appItems} clients={clientItems} loading={apps.isPending || clients.isPending} onOpen={setTab} />
              <ApplicationsCard query={apps} clients={clientItems} selectedId={selected?.application_id} onSelect={setSelectedId} onMove={onMove} movePending={move.isPending} onAdd={() => setAdding("app")} />
              <ClientsCard query={clients} onCreate={() => setAdding("client")} onRetire={(id) => retire.mutate(id)} retiring={retire.isPending ? retire.variables : undefined} />
              <GuideCards onOpen={setTab} />
            </>
          ) : null}
          {tab === "applications" ? (
            <ApplicationsCard query={apps} clients={clientItems} selectedId={selected?.application_id} onSelect={setSelectedId} onMove={onMove} movePending={move.isPending} onAdd={() => setAdding("app")} />
          ) : null}
          {tab === "oauth" ? (
            <ClientsCard query={clients} onCreate={() => setAdding("client")} onRetire={(id) => retire.mutate(id)} retiring={retire.isPending ? retire.variables : undefined} />
          ) : null}
          {tab === "enforcement" ? <EnforcementPanel apps={appItems} clients={clientItems} loading={apps.isPending} /> : null}
          {tab === "scopes" ? <ScopesPanel clients={clientItems} loading={clients.isPending} /> : null}
          {tab === "credentials" ? <CredentialsPanel apps={appItems} clients={clientItems} loading={apps.isPending || clients.isPending} /> : null}
          {tab === "test" ? (
            <Panel icon={SquareCheckBig} title="Test & validate" description="Connect your application, then watch its first access questions arrive.">
              <div className="p-5">{apps.isPending ? <LoadingRows rows={3} /> : <ConnectGuide apps={appItems} />}</div>
            </Panel>
          ) : null}
        </div>
        {wide && panelTab && selected ? (
          <DetailsPanel app={selected} clients={clientItems} onClose={closePanel} onMove={onMove} movePending={move.isPending} onOpen={setTab} />
        ) : null}
      </div>

      {/* Phones and tablets: the same details slide in from the end edge, over the page. */}
      <ModalOverlay
        isOpen={!wide && panelTab && Boolean(selected)}
        onOpenChange={(o) => !o && closePanel()}
        isDismissable
        className="fixed inset-0 z-50 bg-scrim entering:animate-fade-in"
      >
        <Modal className="fixed inset-y-0 end-0 w-full max-w-md overflow-y-auto bg-surface shadow-pop entering:animate-slide-in-end">
          <Dialog aria-label="Application details" className="outline-none">
            {selected ? (
              <DetailsPanel
                app={selected}
                clients={clientItems}
                onClose={closePanel}
                onMove={onMove}
                movePending={move.isPending}
                onOpen={(t) => {
                  closePanel();
                  setTab(t);
                }}
                sheet
              />
            ) : null}
          </Dialog>
        </Modal>
      </ModalOverlay>

      {adding === "app" ? <RegisterApp onClose={() => setAdding(null)} /> : null}
      {adding === "client" ? <CreateClient onClose={() => setAdding(null)} /> : null}
    </div>
  );
}

/* ------------------------------------------------------------------------------------------ pieces */

/** True at the design's desktop width (xl, 1280px), where the details panel sits beside the tables. The server
 * renders the narrow layout, which never shows a panel the person did not ask for. */
const WIDE_QUERY = "(min-width: 1280px)";
function useWide(): boolean {
  return useSyncExternalStore(
    (notify) => {
      const mq = window.matchMedia(WIDE_QUERY);
      mq.addEventListener("change", notify);
      return () => mq.removeEventListener("change", notify);
    },
    () => window.matchMedia(WIDE_QUERY).matches,
    () => false,
  );
}

function PageTabs({ tab, onChange }: { tab: TabId; onChange: (t: TabId) => void }) {
  return (
    <Tabs selectedKey={tab} onSelectionChange={(k) => onChange(k as TabId)} className="mt-6">
      <TabList aria-label="Applications sections" className="-mb-px flex gap-1 overflow-x-auto">
        {TABS.map((t) => (
          <Tab
            key={t.id}
            id={t.id}
            className="cursor-default whitespace-nowrap border-b-2 border-transparent px-3.5 pb-3 pt-1 font-display text-[0.95rem] font-semibold text-ink outline-none hover:text-brand-700 selected:border-brand-600 selected:text-brand-600 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-500"
          >
            {t.label}
          </Tab>
        ))}
      </TabList>
      {/* Each tab's content renders below the header band; the panels here only satisfy the tabs pattern. */}
      {TABS.map((t) => (
        <TabPanel key={t.id} id={t.id} className="hidden" />
      ))}
    </Tabs>
  );
}

function IconTile({ icon: Icon, className }: { icon: LucideIcon; className?: string }) {
  return (
    <span className={cn("flex size-8 shrink-0 items-center justify-center rounded-lg bg-brand-50 text-brand-600", className)}>
      <Icon aria-hidden className="size-4.5" />
    </span>
  );
}

/** A white card with the design's icon tile, serif title and a one-line explanation. */
function Panel({
  icon,
  title,
  description,
  actions,
  children,
}: {
  icon: LucideIcon;
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="overflow-hidden rounded-xl border border-border bg-surface shadow-card">
      <header className="flex flex-wrap items-center gap-3 border-b border-border px-4 py-4 sm:gap-4 sm:px-5">
        <IconTile icon={icon} className="size-10 rounded-xl border border-border bg-surface" />
        <div className="min-w-0 flex-1">
          <h2 className="font-display text-lg font-semibold text-ink">{title}</h2>
          {description ? <p className="text-sm text-ink-muted">{description}</p> : null}
        </div>
        {actions ? <div className="flex w-full flex-wrap items-center gap-3 sm:w-auto">{actions}</div> : null}
      </header>
      {children}
    </section>
  );
}

function StatCards({
  apps,
  clients,
  loading,
  onOpen,
}: {
  apps: IntegrationApplication[];
  clients: OAuthClientRecord[];
  loading: boolean;
  onOpen: (t: TabId) => void;
}) {
  const live = apps.filter((a) => a.status !== "RETIRED");
  const health = configurationHealth(apps, clients);
  const findings = securityFindings(apps, clients);
  const liveClients = clients.filter((c) => c.status !== "RETIRED");
  const points = enforcementPoints(apps);
  const cards: { icon: LucideIcon; label: string; value: ReactNode; note: ReactNode; tab: TabId; tone?: "warn" }[] = [
    { icon: LayoutGrid, label: "Applications", value: live.length, note: `${live.filter((a) => a.status === "ACTIVE").length} active`, tab: "applications" },
    { icon: KeyRound, label: "OAuth Clients", value: liveClients.length, note: `${liveClients.filter((c) => c.status === "ACTIVE").length} active`, tab: "oauth" },
    { icon: ShieldHalf, label: "Enforcement Points", value: points.length, note: points.length ? "AUTHZEN" : "None yet", tab: "enforcement" },
    {
      icon: SquareCheckBig,
      label: "Configuration Health",
      value: health === null ? "—" : `${health}%`,
      note:
        health === null ? (
          "No applications"
        ) : (
          <span role="meter" aria-label="Configuration health" aria-valuenow={health} aria-valuemin={0} aria-valuemax={100} className="block h-1.5 w-full overflow-hidden rounded-full bg-sunken">
            <span className={cn("block h-full rounded-full", health >= 75 ? "bg-ok-solid" : health >= 50 ? "bg-warn-solid" : "bg-danger-solid")} style={{ width: `${health}%` }} />
          </span>
        ),
      tab: "applications",
    },
    {
      icon: ShieldCheck,
      label: "Security Findings",
      value: findings.length,
      note: findings.length ? <span className="rounded-full bg-warn-bg px-2 py-0.5 font-medium text-warn-fg">Needs review</span> : "None",
      tab: findings[0]?.tab ?? "credentials",
      tone: findings.length ? "warn" : undefined,
    },
  ];
  return (
    <ul className="grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3 2xl:grid-cols-5">
      {cards.map((c, i) => (
        <li key={c.label} className={cn(i === cards.length - 1 && "col-span-2 md:col-span-1")}>
          <button
            type="button"
            onClick={() => onOpen(c.tab)}
            className={cn(
              "flex h-full w-full flex-col rounded-xl border bg-surface p-3.5 text-start shadow-card outline-none transition-shadow hover:shadow-pop focus-visible:ring-2 focus-visible:ring-brand-500 sm:p-4",
              c.tone === "warn" ? "border-warn-solid/40" : "border-border",
            )}
          >
            <span className="flex items-start gap-2.5 sm:gap-3">
              <IconTile icon={c.icon} />
              <span className="min-w-0 font-display text-[0.8rem] font-semibold leading-snug text-ink sm:text-sm">{c.label}</span>
            </span>
            <span className="tabular mt-2.5 text-2xl font-bold text-ink sm:mt-3 sm:text-center sm:text-3xl">
              {loading ? <span className="inline-block h-8 w-10 animate-pulse rounded bg-sunken" /> : c.value}
            </span>
            <span className="mt-1.5 text-xs text-ink-muted sm:text-center">{loading ? null : c.note}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function StatusPill({ status }: { status: string }) {
  const tone =
    status === "ACTIVE"
      ? "bg-ok-bg text-ok-fg"
      : status === "TESTING"
        ? "bg-info-bg text-info-fg"
        : status === "SUSPENDED"
          ? "bg-warn-bg text-warn-fg"
          : "bg-neutral-bg text-neutral-fg";
  const label = STATUS_LABEL[status as AppStatus] ?? status.charAt(0) + status.slice(1).toLowerCase();
  return (
    <span className={cn("inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-3 py-1 text-sm font-medium", tone)}>
      {status === "ACTIVE" ? <CheckCircle2 aria-hidden className="size-4 fill-ok-solid text-ok-bg" /> : <span aria-hidden className="size-2 rounded-full bg-current" />}
      {label}
    </span>
  );
}

function Chip({ children }: { children: ReactNode }) {
  return <span className="inline-flex whitespace-nowrap rounded-md bg-brand-50 px-3 py-1 text-sm font-medium text-brand-700">{children}</span>;
}

function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      aria-label={`Copy ${label} ${value}`}
      title="Copy"
      onClick={(e) => {
        e.stopPropagation();
        void navigator.clipboard?.writeText(value).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        });
      }}
      className="inline-flex rounded p-0.5 text-ink-subtle outline-none hover:bg-hover hover:text-ink focus-visible:ring-2 focus-visible:ring-brand-500"
    >
      {copied ? <Check aria-hidden className="size-3.5 text-ok-fg" /> : <Copy aria-hidden className="size-3.5" />}
      <span role="status" className="sr-only">
        {copied ? "Copied" : ""}
      </span>
    </button>
  );
}

const th = "whitespace-nowrap px-3 py-3 text-start text-sm font-medium text-ink first:ps-5 last:pe-5";
const td = "px-3 py-4 align-middle text-sm text-ink first:ps-5 last:pe-5";

function ApplicationsCard({
  query,
  clients,
  selectedId,
  onSelect,
  onMove,
  movePending,
  onAdd,
}: {
  query: UseQueryResult<Items<IntegrationApplication>>;
  clients: OAuthClientRecord[];
  selectedId?: string;
  onSelect: (id: string) => void;
  onMove: (id: string, to: AppStatus) => void;
  movePending: boolean;
  onAdd: () => void;
}) {
  const [search, setSearch] = useState("");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [status, setStatus] = useState<string>("");
  const [env, setEnv] = useState<string>("");
  const count = query.data?.items.length;
  const filterCount = (status ? 1 : 0) + (env ? 1 : 0);

  return (
    <Panel
      icon={LayoutGrid}
      title={`Applications${count === undefined ? "" : ` (${count})`}`}
      description="The systems that use Zoiko iD for identity, verification and access decisions."
      actions={
        <>
          <label className="relative block min-w-0 flex-1 sm:flex-none">
            <span className="sr-only">Search applications</span>
            <Search aria-hidden className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-ink-subtle" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search applications..."
              className="h-10 w-full sm:w-56 rounded-control border border-border bg-surface ps-9 pe-3 text-sm text-ink outline-none placeholder:text-ink-subtle focus:border-brand-500 focus-visible:ring-2 focus-visible:ring-brand-500/30"
            />
          </label>
          <button
            type="button"
            aria-expanded={filtersOpen}
            onClick={() => setFiltersOpen((o) => !o)}
            className="flex h-10 items-center gap-2 rounded-control border border-border bg-surface px-3.5 text-sm font-medium text-ink outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-brand-500"
          >
            <Filter aria-hidden className="size-4" /> Filters
            {filterCount ? <span className="tabular rounded-full bg-brand-600 px-1.5 text-2xs font-semibold text-on-brand">{filterCount}</span> : null}
          </button>
        </>
      }
    >
      {filtersOpen ? (
        <div className="flex flex-wrap items-end gap-4 border-b border-border bg-canvas px-5 py-3">
          <FilterSelect label="Status" value={status} onChange={setStatus} options={Object.entries(STATUS_LABEL).map(([id, label]) => ({ id, label }))} />
          <FilterSelect label="Environment" value={env} onChange={setEnv} options={Object.entries(ENV_LABEL).map(([id, label]) => ({ id, label }))} />
          {filterCount ? (
            <button type="button" onClick={() => {
                setStatus("");
                setEnv("");
              }} className="h-9 text-sm font-medium text-brand-600 hover:underline">
              Clear filters
            </button>
          ) : null}
        </div>
      ) : null}
      <QueryView query={query}>
        {(r) => {
          const q = search.trim().toLowerCase();
          const rows = r.items.filter(
            (a) =>
              (!status || a.status === status) &&
              (!env || a.environment === env) &&
              (!q || a.name.toLowerCase().includes(q) || a.application_id.includes(q) || (a.pep_client_id ?? "").toLowerCase().includes(q)),
          );
          if (!r.items.length)
            return (
              <EmptyState
                title="No applications yet"
                icon={LayoutGrid}
                action={
                  <button type="button" onClick={onAdd} className="inline-flex h-10 items-center gap-2 rounded-control bg-brand-600 px-4 text-sm font-semibold text-on-brand hover:bg-brand-700">
                    <Plus aria-hidden className="size-4" /> Add Application
                  </button>
                }
              >
                Add the first system of yours that Zoiko iD will sign people in to or give access decisions for.
              </EmptyState>
            );
          if (!rows.length) return <p className="px-5 py-8 text-center text-sm text-ink-muted">No applications match the search or filters.</p>;
          const actionsFor = (a: IntegrationApplication) => (
            <ActionMenu
              label={`Actions for ${a.name}`}
              onAction={(id) => (id === "view" ? onSelect(a.application_id) : onMove(a.application_id, id as AppStatus))}
              items={[
                { id: "view", label: "View details" },
                ...(NEXT[a.status] ?? []).map((n, i) => ({ id: n.to, label: n.label, disabled: movePending, separatorBefore: i === 0, danger: n.to === "SUSPENDED" })),
              ]}
            />
          );
          return (
            <>
            {/* Phones: one card per application; tapping it opens the details sheet. */}
            <ul className="divide-y divide-border md:hidden">
              {rows.map((a) => (
                <li key={a.application_id} className="flex gap-2 px-4 py-4">
                  <button type="button" onClick={() => onSelect(a.application_id)} className="min-w-0 flex-1 space-y-2 text-start outline-none focus-visible:ring-2 focus-visible:ring-brand-500">
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="break-all text-[0.95rem] font-semibold text-brand-600">{a.name}</span>
                      <StatusPill status={a.status} />
                    </span>
                    <span className="block text-xs text-ink-muted">ID: {shortId(a.application_id)}</span>
                    <span className="flex flex-wrap items-center gap-2 text-sm text-ink">
                      <Chip>{ENV_LABEL[a.environment] ?? a.environment}</Chip>
                      {a.protocols.join(", ")}
                    </span>
                    {a.pep_client_id ? (
                      <span className="block break-all text-xs text-ink-muted">
                        Enforcement point: <span className="text-ink">{a.pep_client_id}</span>
                      </span>
                    ) : null}
                    <span className="block text-xs text-ink-muted">Last updated {when(a.updated_at)}</span>
                  </button>
                  <div className="shrink-0">{actionsFor(a)}</div>
                </li>
              ))}
            </ul>
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full min-w-[52rem]">
                <caption className="sr-only">Applications</caption>
                <thead className="border-b border-border">
                  <tr>
                    <th scope="col" className={th}>Application</th>
                    <th scope="col" className={th}>Environment</th>
                    <th scope="col" className={th}>Protocols</th>
                    <th scope="col" className={th}>Enforcement Point</th>
                    <th scope="col" className={th}>Status</th>
                    <th scope="col" className={th}>Last Updated</th>
                    <th scope="col" className={th}><span className="sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {rows.map((a) => {
                    const sel = a.application_id === selectedId;
                    return (
                      <tr key={a.application_id} className={cn("cursor-pointer hover:bg-hover", sel && "bg-brand-50/60")} onClick={() => onSelect(a.application_id)}>
                        <td className={td}>
                          <button
                            type="button"
                            aria-pressed={sel}
                            onClick={(e) => {
                              e.stopPropagation();
                              onSelect(a.application_id);
                            }}
                            className="text-start text-[0.95rem] font-semibold text-brand-600 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-brand-500"
                          >
                            {a.name}
                          </button>
                          <div className="mt-0.5 flex items-center gap-1 text-xs text-ink-muted">
                            ID: <span title={a.application_id}>{shortId(a.application_id)}</span>
                            <CopyButton value={a.application_id} label="application ID" />
                          </div>
                        </td>
                        <td className={td}>
                          <Chip>{ENV_LABEL[a.environment] ?? a.environment}</Chip>
                        </td>
                        <td className={td}>{a.protocols.join(", ")}</td>
                        <td className={cn(td, "max-w-[14rem] break-all")}>{a.pep_client_id ?? <span className="text-ink-subtle">—</span>}</td>
                        <td className={td}>
                          <StatusPill status={a.status} />
                        </td>
                        <td className={cn(td, "whitespace-nowrap")}>{when(a.updated_at)}</td>
                        <td className={cn(td, "text-end")} onClick={(e) => e.stopPropagation()}>
                          {actionsFor(a)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            </>
          );
        }}
      </QueryView>
      {clients.length === 0 && (query.data?.items.length ?? 0) > 0 ? (
        <p className="border-t border-border px-5 py-3 text-xs text-ink-muted">No OAuth client exists yet: the applications above cannot sign in until one is created.</p>
      ) : null}
    </Panel>
  );
}

function FilterSelect({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: { id: string; label: string }[] }) {
  return (
    <label className="flex flex-col gap-1 text-xs font-medium text-ink-muted">
      {label}
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-9 min-w-40 rounded-control border border-border bg-surface px-2.5 text-sm text-ink outline-none focus:border-brand-500"
      >
        <option value="">All</option>
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

function ClientsCard({
  query,
  onCreate,
  onRetire,
  retiring,
}: {
  query: UseQueryResult<Items<OAuthClientRecord>>;
  onCreate: () => void;
  onRetire: (id: string) => void;
  retiring?: string;
}) {
  const count = query.data?.items.length;
  const clientActions = (c: OAuthClientRecord) => (
    <ActionMenu
      label={`Actions for ${c.client_id}`}
      trigger={
        <AriaButton
          aria-label={`Actions for ${c.client_id}`}
          className="inline-flex size-9 items-center justify-center rounded-lg border border-border bg-surface text-ink outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-brand-500"
        >
          <MoreHorizontal aria-hidden className="size-4" />
        </AriaButton>
      }
      onAction={(id) => {
        if (id === "copy") void navigator.clipboard?.writeText(c.client_id);
        if (id === "retire") onRetire(c.client_id);
      }}
      items={[
        { id: "copy", label: "Copy client ID", icon: <Copy aria-hidden className="size-4" /> },
        {
          id: "retire",
          label: retiring === c.client_id ? "Retiring…" : "Retire client",
          danger: true,
          separatorBefore: true,
          disabled: c.first_party || c.status === "RETIRED" || retiring !== undefined,
        },
      ]}
    />
  );
  return (
    <Panel
      icon={ShieldHalf}
      title={`OAuth Clients${count === undefined ? "" : ` (${count})`}`}
      description="Clients that use your application to sign in or request tokens."
      actions={
        <button
          type="button"
          onClick={onCreate}
          className="flex h-11 w-full items-center justify-center gap-2 rounded-control bg-brand-600 px-4 text-[0.95rem] sm:w-auto font-semibold text-on-brand shadow-sm outline-none hover:bg-brand-700 focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2"
        >
          <Plus aria-hidden className="size-4.5" /> Create Client
        </button>
      }
    >
      <QueryView query={query}>
        {(r) =>
          r.items.length ? (
            <>
            {/* Phones: one card per client with everything the table shows. */}
            <ul className="divide-y divide-border md:hidden">
              {r.items.map((c) => (
                <li key={c.client_id} className="flex gap-2 px-4 py-4">
                  <div className="min-w-0 flex-1 space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[0.95rem] font-semibold text-ink">{clientName(c)}</span>
                      <Chip>{clientKind(c)}</Chip>
                      <StatusPill status={c.status} />
                    </div>
                    <div className="flex min-w-0 items-center gap-1.5 text-xs text-ink-muted">
                      <span className="truncate" title={c.client_id}>
                        {c.client_id}
                      </span>
                      <CopyButton value={c.client_id} label="client ID" />
                    </div>
                    <p className="text-xs text-ink-muted">
                      {clientRuns(c)} · <span className="text-ink">{grantLabels(c).join(", ")}</span>
                    </p>
                    {c.redirect_uris.map((u) => (
                      <p key={u} className="flex items-start gap-1 break-all text-xs text-ink">
                        {u}
                        {isLoopback(u) ? <AlertTriangle aria-label="Local callback" className="mt-0.5 size-3.5 shrink-0 text-warn-solid" /> : null}
                      </p>
                    ))}
                  </div>
                  <div className="shrink-0">{clientActions(c)}</div>
                </li>
              ))}
            </ul>
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full min-w-[56rem]">
                <caption className="sr-only">OAuth clients</caption>
                <thead className="border-b border-border">
                  <tr>
                    <th scope="col" className={th}>Client ID</th>
                    <th scope="col" className={th}>Client Name</th>
                    <th scope="col" className={th}>Type</th>
                    <th scope="col" className={th}>Grant Types</th>
                    <th scope="col" className={th}>Redirect URIs</th>
                    <th scope="col" className={th}>Status</th>
                    <th scope="col" className={th}>Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {r.items.map((c) => (
                    <tr key={c.client_id}>
                      <td className={cn(td, "max-w-[15rem]")}>
                        <span className="flex items-center gap-1.5">
                          <span className="truncate text-[0.8rem]" title={c.client_id}>
                            {c.client_id}
                          </span>
                          <CopyButton value={c.client_id} label="client ID" />
                        </span>
                      </td>
                      <td className={cn(td, "text-[0.8rem] leading-relaxed")}>
                        {clientName(c)}
                        <br />({clientRuns(c)})
                      </td>
                      <td className={td}>
                        <Chip>{clientKind(c)}</Chip>
                      </td>
                      <td className={cn(td, "text-[0.8rem] leading-relaxed")}>
                        {grantLabels(c).map((g) => (
                          <div key={g}>{g}</div>
                        ))}
                      </td>
                      <td className={cn(td, "max-w-[14rem] break-all text-[0.8rem]")}>
                        {c.redirect_uris.length ? (
                          c.redirect_uris.map((u) => (
                            <div key={u} className="flex items-start gap-1">
                              {u}
                              {isLoopback(u) ? <AlertTriangle aria-label="Local callback" className="mt-0.5 size-3.5 shrink-0 text-warn-solid" /> : null}
                            </div>
                          ))
                        ) : (
                          <span className="text-ink-subtle">—</span>
                        )}
                      </td>
                      <td className={td}>
                        <StatusPill status={c.status} />
                      </td>
                      <td className={td}>{clientActions(c)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            </>
          ) : (
            <EmptyState title="No OAuth clients yet" icon={KeyRound}>
              Create one for each application, then use its client ID when you register the application.
            </EmptyState>
          )
        }
      </QueryView>
    </Panel>
  );
}

function GuideCards({ onOpen }: { onOpen: (t: TabId) => void }) {
  const cards: { icon: LucideIcon; title: string; body: string; href?: string; tab?: TabId }[] = [
    { icon: Code2, title: "Integration guide", body: "Step-by-step setup, examples and SDKs for your application.", href: "/admin/developers" },
    { icon: ShieldHalf, title: "Test & validate", body: "Run a test sign-in, token flow and enforcement check.", tab: "test" },
    { icon: Layers, title: "Scopes & policies", body: "Manage OAuth scopes, access policies and consent.", tab: "scopes" },
  ];
  const cls =
    "group flex h-full gap-4 rounded-xl border border-border bg-surface p-5 text-start shadow-card outline-none transition-shadow hover:shadow-pop focus-visible:ring-2 focus-visible:ring-brand-500";
  return (
    <ul className="grid gap-4 md:grid-cols-3">
      {cards.map((c) => {
        const body = (
          <>
            <IconTile icon={c.icon} className="size-10 rounded-xl" />
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="font-display text-[0.95rem] font-semibold text-ink">{c.title}</span>
              <span className="mt-1 text-sm text-ink-muted">{c.body}</span>
              <ArrowRight aria-hidden className="ms-auto mt-3 size-5 text-brand-600 transition-transform group-hover:translate-x-0.5" />
            </span>
          </>
        );
        return (
          <li key={c.title}>
            {c.href ? (
              <a href={c.href} className={cls}>
                {body}
              </a>
            ) : (
              <button type="button" onClick={() => onOpen(c.tab!)} className={cn(cls, "w-full")}>
                {body}
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/* ------------------------------------------------------------------------------------ details panel */

type DetailTab = "summary" | "configuration" | "security" | "activity";

function DetailsPanel({
  app,
  clients,
  onClose,
  onMove,
  movePending,
  onOpen,
  sheet = false,
}: {
  app: IntegrationApplication;
  clients: OAuthClientRecord[];
  onClose: () => void;
  onMove: (id: string, to: AppStatus) => void;
  movePending: boolean;
  onOpen: (t: TabId) => void;
  /** Rendered inside the phone/tablet slide-in sheet rather than beside the tables. */
  sheet?: boolean;
}) {
  const [tab, setTab] = useState<DetailTab>("summary");
  const checks = useMemo(() => appChecks(app, clients), [app, clients]);
  const passing = checks.filter((c) => c.ok).length;
  const next = NEXT[app.status] ?? [];

  return (
    <aside aria-label="Application details" className={cn("bg-surface px-5 py-6", sheet ? "min-h-dvh" : "border-s border-border")}>
      <div className="flex items-center gap-3">
        <LayoutGrid aria-hidden className="size-6 text-brand-600" />
        <h2 className="flex-1 font-display text-lg font-semibold text-ink">Application details</h2>
        <button type="button" onClick={onClose} aria-label="Close details" className="rounded-md p-1 text-ink outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-brand-500">
          <X aria-hidden className="size-5" />
        </button>
      </div>

      <div className="mt-6 flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-3">
            <span className="break-all text-xl font-bold text-ink">{app.name}</span>
            <StatusPill status={app.status} />
          </div>
          <div className="mt-1 flex items-center gap-1 text-sm text-ink-muted">
            ID: <span title={app.application_id}>{shortId(app.application_id)}</span>
            <CopyButton value={app.application_id} label="application ID" />
          </div>
        </div>
        <ActionMenu
          label={`Actions for ${app.name}`}
          trigger={
            <AriaButton
              aria-label={`Actions for ${app.name}`}
              className="inline-flex size-10 items-center justify-center rounded-lg border border-border bg-surface text-ink outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-brand-500"
            >
              <MoreHorizontal aria-hidden className="size-5" />
            </AriaButton>
          }
          onAction={(id) => onMove(app.application_id, id as AppStatus)}
          items={
            next.length
              ? next.map((n) => ({ id: n.to, label: n.label, disabled: movePending, danger: n.to === "SUSPENDED" }))
              : [{ id: "none", label: "No lifecycle moves", disabled: true }]
          }
        />
      </div>

      <Tabs selectedKey={tab} onSelectionChange={(k) => setTab(k as DetailTab)} className="mt-6">
        <TabList aria-label="Application details sections" className="flex gap-5 border-b border-border">
          {(["summary", "configuration", "security", "activity"] as const).map((t) => (
            <Tab
              key={t}
              id={t}
              className="-mb-px cursor-default border-b-2 border-transparent pb-2.5 text-[0.8rem] font-medium capitalize text-ink outline-none hover:text-brand-700 selected:border-brand-600 selected:font-semibold selected:text-brand-600 focus-visible:ring-2 focus-visible:ring-brand-500"
            >
              {t}
            </Tab>
          ))}
        </TabList>
        <TabPanel id="summary" className="outline-none">
          <Facts
            rows={[
              ["Environment", <Chip key="e">{ENV_LABEL[app.environment] ?? app.environment}</Chip>],
              ["Protocols", app.protocols.join(", ")],
              ["Enforcement point", app.pep_client_id ?? "—"],
              ["Application type", appKind(app.protocols)],
              ["Owner", app.owner_principal_id ? <IdText key="o" value={app.owner_principal_id} label="owner ID" /> : "—"],
              ["Created", when(app.created_at)],
              ["Last updated", when(app.updated_at)],
            ]}
          />
          <section className="mt-6 rounded-xl border border-border p-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-display text-[0.95rem] font-semibold text-ink">Configuration checks</h3>
              <span className={cn("text-sm font-semibold", passing === checks.length ? "text-ok-fg" : "text-warn-fg")}>
                {passing} of {checks.length} passing
              </span>
            </div>
            <ul className="mt-4 space-y-4">
              {checks.map((c) => (
                <li key={c.id} className="flex items-start gap-3">
                  {c.ok ? (
                    <CheckCircle2 aria-label="Passing" className="size-5 shrink-0 fill-ok-solid text-surface" />
                  ) : (
                    <AlertTriangle aria-label="Needs attention" className="size-5 shrink-0 text-warn-solid" />
                  )}
                  <div className="min-w-0 flex-1">
                    <p className={cn("text-sm text-ink", !c.ok && "font-semibold")}>{c.label}</p>
                    {!c.ok && c.detail ? <p className="mt-1 text-xs text-ink-muted">{c.detail}</p> : null}
                    {!c.ok && c.fix ? (
                      <button
                        type="button"
                        onClick={() => onOpen(c.fix!.tab)}
                        className="mt-2 rounded-lg border border-border px-3.5 py-1.5 text-sm font-medium text-ink outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-brand-500"
                      >
                        {c.fix.label}
                      </button>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          </section>
        </TabPanel>
        <TabPanel id="configuration" className="outline-none">
          <Facts
            rows={[
              ["Redirect URIs", app.redirect_uris.length ? <List key="r" items={app.redirect_uris} /> : "—"],
              ["Resources", app.resource_ids.length ? <List key="res" items={app.resource_ids} /> : "—"],
              ["Obligations", app.pep_profile.obligations.length ? <List key="ob" items={app.pep_profile.obligations.map(human)} /> : "—"],
              ["Context fields", app.pep_profile.context_fields.length ? <List key="cf" items={app.pep_profile.context_fields} /> : "—"],
              ["Credential", human(app.credential_profile)],
              ["Revision", `#${app.configuration_revision}`],
            ]}
          />
        </TabPanel>
        <TabPanel id="security" className="outline-none">
          <Facts
            rows={[
              ["Risk floor", app.risk_floor],
              ["Evidence floor", app.evidence_floor],
              ["Credential", human(app.credential_profile)],
              [
                "Local callbacks",
                app.redirect_uris.some(isLoopback) ? (
                  <span key="l" className="inline-flex items-center gap-1 text-warn-fg">
                    <AlertTriangle aria-hidden className="size-3.5" /> Present
                  </span>
                ) : (
                  "None"
                ),
              ],
            ]}
          />
        </TabPanel>
        <TabPanel id="activity" className="outline-none">
          <ol className="mt-5 space-y-4 border-s border-border ps-4">
            <li>
              <p className="text-sm font-medium text-ink">Current state: {STATUS_LABEL[app.status]}</p>
              <p className="text-xs text-ink-muted">
                Configuration revision #{app.configuration_revision} · {when(app.updated_at)}
              </p>
            </li>
            <li>
              <p className="text-sm font-medium text-ink">Registered</p>
              <p className="text-xs text-ink-muted">{when(app.created_at)}</p>
            </li>
          </ol>
          <a href="/admin/evidence" className="mt-5 inline-flex items-center gap-1 text-sm font-medium text-brand-600 hover:underline">
            Full history in Evidence &amp; Audit <ArrowRight aria-hidden className="size-4" />
          </a>
        </TabPanel>
      </Tabs>
    </aside>
  );
}

function human(v: string): string {
  const s = v.replace(/_/g, " ").toLowerCase();
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function IdText({ value, label }: { value: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1">
      <span title={value}>{shortId(value)}</span>
      <CopyButton value={value} label={label} />
    </span>
  );
}

function List({ items }: { items: string[] }) {
  return (
    <ul className="space-y-0.5">
      {items.map((i) => (
        <li key={i} className="break-all">
          {i}
        </li>
      ))}
    </ul>
  );
}

function Facts({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="mt-5 grid grid-cols-[8.5rem_minmax(0,1fr)] items-center gap-x-3 gap-y-4 border-b border-border pb-6">
      {rows.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-xs text-ink-muted">{k}</dt>
          <dd className="break-words text-xs text-ink">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

/* --------------------------------------------------------------------------------- secondary tabs */

function EnforcementPanel({ apps, clients, loading }: { apps: IntegrationApplication[]; clients: OAuthClientRecord[]; loading: boolean }) {
  const rows = apps.filter((a) => a.protocols.includes("AUTHZEN") || a.pep_client_id);
  return (
    <Panel icon={ShieldHalf} title={`Enforcement Points (${enforcementPoints(apps).length})`} description="Where your applications ask Zoiko iD for access decisions (AUTHZEN).">
      {loading ? (
        <LoadingRows rows={3} />
      ) : rows.length ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[48rem]">
            <thead className="border-b border-border">
              <tr>
                <th scope="col" className={th}>Application</th>
                <th scope="col" className={th}>Enforcement point client</th>
                <th scope="col" className={th}>Client status</th>
                <th scope="col" className={th}>Obligations</th>
                <th scope="col" className={th}>Context fields</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {rows.map((a) => {
                const c = clients.find((x) => x.client_id === a.pep_client_id);
                return (
                  <tr key={a.application_id}>
                    <td className={cn(td, "font-semibold")}>{a.name}</td>
                    <td className={cn(td, "break-all")}>{a.pep_client_id ?? <span className="text-warn-fg">Not set</span>}</td>
                    <td className={td}>{c ? <StatusPill status={c.status} /> : <span className="text-ink-subtle">—</span>}</td>
                    <td className={td}>{a.pep_profile.obligations.map(human).join(", ") || "—"}</td>
                    <td className={td}>{a.pep_profile.context_fields.join(", ") || "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <EmptyState title="No enforcement points yet" icon={ShieldHalf}>
          Register an application with the AUTHZEN protocol and an enforcement point client to ask for access decisions.
        </EmptyState>
      )}
    </Panel>
  );
}

const SCOPE_LABEL: Record<string, string> = {
  openid: "Sign people in",
  "verification:read": "Read verification results",
  "verification:execute": "Start verifications",
  "presentation:request": "Request credentials",
};

function ScopesPanel({ clients, loading }: { clients: OAuthClientRecord[]; loading: boolean }) {
  const live = clients.filter((c) => c.status !== "RETIRED");
  return (
    <Panel
      icon={Layers}
      title="Scopes & Policies"
      description="What each client may ask for. Access policies decide what is then allowed."
      actions={
        <ButtonLink href="/admin/decisions" variant="secondary">
          Access decisions <ArrowRight aria-hidden className="size-4" />
        </ButtonLink>
      }
    >
      {loading ? (
        <LoadingRows rows={3} />
      ) : live.length ? (
        <ul className="divide-y divide-border">
          {live.map((c) => (
            <li key={c.client_id} className="flex flex-wrap items-start gap-4 px-5 py-4">
              <div className="w-64 min-w-0">
                <p className="text-sm font-semibold text-ink">{clientName(c)}</p>
                <p className="truncate text-xs text-ink-muted" title={c.client_id}>
                  {c.client_id}
                </p>
              </div>
              <div className="flex min-w-0 flex-1 flex-wrap gap-2">
                {c.scopes.length ? (
                  c.scopes.map((s) => (
                    <span key={s} title={s} className="rounded-md bg-brand-50 px-2.5 py-1 text-xs font-medium text-brand-700">
                      {SCOPE_LABEL[s] ?? s}
                    </span>
                  ))
                ) : (
                  <span className="text-sm text-ink-subtle">No scopes</span>
                )}
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState title="No clients to show" icon={Layers}>
          Scopes are chosen when an OAuth client is created.
        </EmptyState>
      )}
    </Panel>
  );
}

function CredentialsPanel({ apps, clients, loading }: { apps: IntegrationApplication[]; clients: OAuthClientRecord[]; loading: boolean }) {
  return (
    <div className="space-y-6">
      <Panel icon={KeyRound} title="Client credentials" description="How each client proves itself. Zoiko iD never holds a secret: only public keys, or PKCE for browser and mobile apps.">
        {loading ? (
          <LoadingRows rows={3} />
        ) : clients.length ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[40rem]">
              <thead className="border-b border-border">
                <tr>
                  <th scope="col" className={th}>Client</th>
                  <th scope="col" className={th}>Proves itself with</th>
                  <th scope="col" className={th}>Public keys</th>
                  <th scope="col" className={th}>Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {clients.map((c) => (
                  <tr key={c.client_id}>
                    <td className={td}>
                      <p className="font-semibold">{clientName(c)}</p>
                      <p className="text-xs text-ink-muted">{c.client_id}</p>
                    </td>
                    <td className={td}>{c.token_auth_method === "none" ? "PKCE (no secret)" : "Signed key (private_key_jwt)"}</td>
                    <td className={cn(td, "text-xs")}>{c.key_ids.length ? c.key_ids.join(", ") : <span className="text-ink-subtle">—</span>}</td>
                    <td className={td}>
                      <StatusPill status={c.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState title="No OAuth clients yet" icon={KeyRound}>
            Credentials appear here once a client exists.
          </EmptyState>
        )}
      </Panel>
      <Panel icon={LayoutGrid} title="Application credential profiles" description="The credential each application was registered with.">
        {loading ? (
          <LoadingRows rows={2} />
        ) : apps.length ? (
          <ul className="divide-y divide-border">
            {apps.map((a) => (
              <li key={a.application_id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 text-sm">
                <span className="font-semibold text-ink">{a.name}</span>
                <span className={cn("rounded-md px-2.5 py-1 text-xs font-medium", a.credential_profile === "secret_exception" ? "bg-warn-bg text-warn-fg" : "bg-brand-50 text-brand-700")}>
                  {human(a.credential_profile)}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState title="No applications yet" icon={LayoutGrid}>
            Register an application to choose its credential.
          </EmptyState>
        )}
      </Panel>
    </div>
  );
}
