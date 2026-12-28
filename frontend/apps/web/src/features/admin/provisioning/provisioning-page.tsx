"use client";

import { LockedButton } from "@/components/plan-lock";
import type { DirectorySync, ProvisioningSourceItem } from "@zoiko/api-client";
import {
  Button,
  Card,
  CopyId,
  DataTable,
  DateTime,
  Dialog,
  EmptyState,
  LoadingRows,
  RiskBadge,
  StatusBadge,
  TextField,
  type Column,
} from "@zoiko/ui";
import { AlertTriangle, Check, Download, Link2, Play, Plus, RefreshCw, ShieldCheck, Users } from "lucide-react";
import { useState } from "react";
import { Tab, TabList, TabPanel, Tabs as AriaTabs } from "react-aria-components";

import { ApiErrorView, QueryView, useCellMutation, useCellQuery } from "@/lib/cell";
import { UserText } from "@/lib/user-text";

import { ConnectionDetails } from "./connection-details";
import { CreateSourceDialog, SOURCES_KEY, SourceError } from "./create-source-dialog";
import { DirectorySyncSection, SYNCS_KEY } from "./directory-sync";

type ProvisioningTabId = "overview" | "connections" | "activity" | "reconciliation";

export function ProvisioningPage() {
  const [tab, setTab] = useState<ProvisioningTabId>("overview");
  const sources = useCellQuery(SOURCES_KEY, (api) => api.provisioning.sources());
  const health = useCellQuery(["admin", "provisioning", "health"], (api) => api.provisioning.health());
  const syncs = useCellQuery(SYNCS_KEY, (api) => api.provisioning.directorySyncs());
  const tenant = useCellQuery(["tenant", "me"], (api) => api.tenant.me());
  const audit = useCellQuery(["admin", "provisioning", "audit"], (api) => api.evidence.auditEvents({ limit: 50 }), {
    enabled: tab === "activity",
  });

  const [creating, setCreating] = useState(false);
  const [suspending, setSuspending] = useState<ProvisioningSourceItem | null>(null);

  const suspend = useCellMutation((api, id: string) => api.provisioning.suspendSource(id), {
    invalidate: [SOURCES_KEY, ["admin", "provisioning", "health"]],
    success: "Provisioning source suspended",
    onSuccess: () => setSuspending(null),
  });
  const [resuming, setResuming] = useState<ProvisioningSourceItem | null>(null);
  const [approval, setApproval] = useState("");
  const resume = useCellMutation((api, v: { id: string; approval: string }) => api.provisioning.resumeSource(v.id, v.approval.trim() || null), {
    invalidate: [SOURCES_KEY, ["admin", "provisioning", "health"]],
    success: "Provisioning source resumed",
    onSuccess: () => closeResume(true),
  });
  function closeResume(force = false) {
    if (resume.isPending && !force) return;
    setResuming(null);
    setApproval("");
    resume.reset();
  }
  const cancelSuspend = () => {
    if (suspend.isPending) return;
    setSuspending(null);
    suspend.reset();
  };

  const sourcesList = sources.data?.items ?? [];
  const syncsList = syncs.data?.items ?? [];
  const syncBySource = new Map<string, DirectorySync>(syncsList.map((d) => [d.source_id, d]));

  const healthyCount = sourcesList.filter((s) => s.status === "ACTIVE").length;
  const attentionCount = sourcesList.filter((s) => s.status !== "ACTIVE").length;

  const envLabel = tenant.data?.deployment_mode
    ? tenant.data.deployment_mode
        .toLowerCase()
        .replaceAll("_", " ")
        .replace(/^\w/, (c) => c.toUpperCase())
    : "Production";
  const regionLabel = tenant.data?.home_cell_id ?? "local";

  const columns: Column<ProvisioningSourceItem>[] = [
    { key: "name", header: "Source", pinned: true, render: (s) => <span className="font-medium"><UserText>{s.display_name}</UserText></span>, sortValue: (s) => s.display_name },
    { key: "status", header: "Status", render: (s) => <StatusBadge state={s.status} kind="Source status" />, sortValue: (s) => s.status },
    { key: "client", header: "OAuth client", render: (s) => <CopyId value={s.client_id} label="client ID" />, sortValue: (s) => s.client_id },
    { key: "id", header: "Source ID", render: (s) => <CopyId value={s.source_id} label="source ID" /> },
    {
      key: "actions",
      header: "Actions",
      align: "end",
      render: (s) =>
        s.status === "ACTIVE" ? (
          <Button size="xs" variant="danger-outline" onPress={() => setSuspending(s)}>
            Suspend
          </Button>
        ) : s.status === "SUSPENDED" ? (
          <LockedButton size="xs" variant="secondary" icon={<Play aria-hidden className="size-3.5" />} onPress={() => setResuming(s)}>
            Resume
          </LockedButton>
        ) : null,
    },
  ];

  const auditEvents = (audit.data?.items ?? []).filter((ev) => {
    const hay = `${ev.event_type} ${ev.target_type} ${ev.action}`.toLowerCase();
    return hay.includes("provisioning") || hay.includes("scim") || hay.includes("directory");
  });

  const tabs: { id: ProvisioningTabId; label: string; content: React.ReactNode }[] = [
    {
      id: "overview",
      label: "Overview",
      content: (
        <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
          <div className="overflow-hidden rounded-2xl border border-border/90 bg-surface shadow-[0_2px_8px_rgba(7,20,38,0.05)]">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/80 bg-canvas/50 px-6 py-4">
              <div className="flex min-w-0 items-center gap-3.5">
                <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-[#EFF6FF] text-[#2563EB] dark:bg-brand-50 dark:text-brand-500">
                  <Link2 aria-hidden="true" className="size-5" />
                </span>
                <div className="min-w-0">
                  <h2 className="font-serif text-xl font-bold leading-snug text-ink sm:text-2xl">Connections</h2>
                  <p className="mt-0.5 text-sm text-ink-muted">
                    Connections {sourcesList.length} · Healthy {healthyCount} · Attention {attentionCount}
                  </p>
                </div>
              </div>
              <LockedButton icon={<Plus aria-hidden className="size-4" />} onPress={() => setCreating(true)}>
                Add connection
              </LockedButton>
            </div>

            <QueryView query={sources} loadingRows={3}>
              {(data) =>
                data.items.length === 0 ? (
                  <div className="px-6 py-10 text-center">
                    <span className="mx-auto flex size-12 items-center justify-center rounded-xl bg-[#EFF6FF] text-[#2563EB] dark:bg-brand-50 dark:text-brand-500">
                      <Users aria-hidden className="size-5" />
                    </span>
                    <h3 className="mt-4 font-serif text-xl font-bold text-ink">No provisioning sources</h3>
                    <p className="mx-auto mt-1.5 max-w-md text-sm text-ink-muted">
                      Register a SCIM 2.0 connection to let an identity provider or HRIS manage accounts.
                    </p>
                    <div className="mt-4">
                      <LockedButton onPress={() => setCreating(true)}>Add connection</LockedButton>
                    </div>
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[540px] text-left text-sm">
                      <thead>
                        <tr className="bg-[#F1F5F9]/90 text-xs font-bold uppercase tracking-wide text-ink-muted dark:bg-sunken">
                          <th className="py-3 pe-3 ps-6">Connection</th>
                          <th className="px-3 py-3">Direction</th>
                          <th className="px-3 py-3">State</th>
                          <th className="px-3 py-3">Last request</th>
                          <th className="py-3 pe-6 ps-3 text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border/80">
                        {data.items.map((s) => {
                          const lastAt = s.last_request_at ?? syncBySource.get(s.source_id)?.last_run_at ?? null;
                          const isSuspended = s.status === "SUSPENDED";
                          return (
                            <tr key={s.source_id} className="transition-colors hover:bg-hover/40">
                              <td className="py-4 pe-3 ps-6">
                                <div className="font-bold text-ink">
                                  <UserText>{s.display_name}</UserText>
                                </div>
                                <div className="mt-0.5 font-mono text-xs text-ink-subtle">{s.client_id}</div>
                              </td>
                              <td className="px-3 py-4 text-ink">Inbound</td>
                              <td className="px-3 py-4">
                                <SourceStatePill status={s.status} />
                              </td>
                              <td className="px-3 py-4 text-ink">{lastAt ? <DateTime value={lastAt} /> : "—"}</td>
                              <td className="py-4 pe-6 ps-3 text-right">
                                {isSuspended ? (
                                  <Button
                                    size="sm"
                                    variant="secondary"
                                    className="opacity-75"
                                    onPress={() => setResuming(s)}
                                  >
                                    Review
                                  </Button>
                                ) : (
                                  <Button size="sm" variant="secondary" onPress={() => setTab("connections")}>
                                    Inspect
                                  </Button>
                                )}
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

            <div className="border-t border-border/80 px-6 py-3 text-xs text-ink-muted">
              Inbound only; outbound is not enabled
            </div>
          </div>

          <div className="space-y-4">
            <div className="overflow-hidden rounded-2xl border border-border/90 bg-surface shadow-[0_2px_8px_rgba(7,20,38,0.05)]">
              <div className="flex flex-wrap items-center gap-3.5 border-b border-border/80 bg-canvas/50 px-6 py-4">
                <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-[#EFF6FF] text-[#2563EB] dark:bg-brand-50 dark:text-brand-500">
                  <ShieldCheck aria-hidden="true" className="size-5" />
                </span>
                <div className="min-w-0">
                  <h2 className="font-serif text-xl font-bold leading-snug text-ink sm:text-2xl">Lifecycle health</h2>
                  <p className="mt-0.5 text-sm text-ink-muted">
                    {health.data?.as_of ? (
                      <>
                        As of <DateTime value={health.data.as_of} />
                      </>
                    ) : (
                      "Live telemetry from SCIM resources and outbox"
                    )}
                  </p>
                </div>
              </div>

              <div className="space-y-4 p-6">
                <QueryView query={health} loadingRows={2}>
                  {(h) => (
                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                      <HealthTile label="Accepted" value={h.accepted} />
                      <HealthTile label="Pending propagation" value={h.pending_propagation} />
                      <HealthTile label="Unresolved drift" value={h.unresolved_drift} />
                      <HealthTile label="Revocation overdue" value={h.revocation_overdue} />
                    </div>
                  )}
                </QueryView>

                <p className="text-sm text-ink-muted">An accepted mutation is not downstream convergence.</p>

                <div className="flex flex-wrap items-center gap-3">
                  <Button variant="secondary" onPress={() => setTab("activity")}>
                    View activity
                  </Button>
                  <Button variant="secondary" onPress={() => setTab("reconciliation")}>
                    Reconcile
                  </Button>
                </div>
              </div>
            </div>

            <div
              role="note"
              className="flex items-start gap-3.5 rounded-2xl border border-[#F5C582] bg-[#FEF3C7]/85 px-6 py-4 text-sm dark:border-amber-700/60 dark:bg-amber-950/40"
            >
              <AlertTriangle aria-hidden="true" className="mt-0.5 size-6 shrink-0 text-[#B45309] dark:text-amber-400" />
              <p className="leading-relaxed text-[#78350F] dark:text-amber-100">
                <span className="me-1.5 font-extrabold tracking-tight text-[#B45309] dark:text-amber-300">
                  SCIM IS NOT AUTHORITY
                </span>
                SCIM supplies directory facts and approved lifecycle instructions. It never establishes identity assurance, legal authority, or privileged access by itself.
              </p>
            </div>
          </div>
        </div>
      ),
    },
    {
      id: "connections",
      label: "Connections",
      content: (
        <div className="space-y-5">
          <Card
            padded={false}
            title="Provisioning sources"
            description="SCIM 2.0 sources that create, update and deprovision users and groups from your HR system or identity provider."
            actions={
              <LockedButton size="sm" icon={<Plus aria-hidden className="size-4" />} onPress={() => setCreating(true)}>
                Register source
              </LockedButton>
            }
          >
            <QueryView query={sources}>
              {(data) => (
                <DataTable
                  caption="Provisioning sources"
                  columns={columns}
                  rows={data.items}
                  rowKey={(s) => s.source_id}
                  empty={
                    <EmptyState
                      icon={Users}
                      title="No provisioning sources"
                      action={
                        <LockedButton size="sm" onPress={() => setCreating(true)}>
                          Register source
                        </LockedButton>
                      }
                    >
                      Register a source to let an identity provider manage accounts through SCIM.
                    </EmptyState>
                  }
                />
              )}
            </QueryView>
          </Card>
          <Card title="Connecting a SCIM client" description="Every source uses the same endpoint; the OAuth client decides which source it acts for.">
            <ConnectionDetails />
          </Card>
        </div>
      ),
    },
    {
      id: "activity",
      label: "Activity",
      content: (
        <div className="space-y-5">
          <Card
            title="Directory sync runs"
            description="Recent scheduled and manual reconciliation runs across your connected directories."
            actions={
              <Button size="sm" variant="secondary" icon={<RefreshCw aria-hidden className="size-3.5" />} onPress={() => setTab("reconciliation")}>
                Manage syncs
              </Button>
            }
          >
            {syncsList.length === 0 ? (
              <p className="text-sm text-ink-muted">No directory syncs connected yet.</p>
            ) : (
              <ul className="divide-y divide-border/80 text-sm">
                {syncsList.map((d) => (
                  <li key={d.sync_id} className="flex flex-wrap items-center justify-between gap-2 py-3 first:pt-0 last:pb-0">
                    <div>
                      <p className="font-semibold text-ink">
                        <UserText>{d.display_name}</UserText>
                      </p>
                      <p className="text-xs text-ink-muted">
                        Last run: {d.last_run_at ? <DateTime value={d.last_run_at} /> : "Not run yet"}
                        {d.last_error ? ` · ${d.last_error}` : ""}
                      </p>
                    </div>
                    <StatusBadge state={d.last_outcome ?? d.status} kind="Sync outcome" />
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card
            title="Provisioning audit events"
            description="Immutable security and lifecycle audit records recorded for SCIM sources and directory syncs."
          >
            {audit.isPending ? (
              <LoadingRows rows={3} />
            ) : audit.isError ? (
              <ApiErrorView error={audit.error} />
            ) : auditEvents.length === 0 ? (
              <p className="text-sm text-ink-muted">No provisioning audit events recorded yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="text-xs font-bold uppercase tracking-wide text-ink-muted">
                      <th className="py-2 pr-3">When</th>
                      <th className="pr-3">Event</th>
                      <th className="pr-3">Action</th>
                      <th className="pr-3">Target</th>
                      <th>Outcome</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/80">
                    {auditEvents.map((ev) => (
                      <tr key={ev.audit_id}>
                        <td className="py-2.5 pr-3 whitespace-nowrap text-xs text-ink-muted">
                          <DateTime value={ev.occurred_at} />
                        </td>
                        <td className="pr-3 font-mono text-xs text-ink">{ev.event_type}</td>
                        <td className="pr-3 text-ink">{ev.action}</td>
                        <td className="pr-3 font-mono text-xs text-ink-muted">{ev.target_ref}</td>
                        <td>
                          <StatusBadge state={ev.outcome} kind="Audit outcome" />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      ),
    },
    {
      id: "reconciliation",
      label: "Reconciliation",
      content: <DirectorySyncSection sources={sourcesList} />,
    },
  ];

  return (
    <div className="zid-provisioning-theme space-y-5">
      <ProvisioningHeroHeader />

      <div className="flex flex-wrap items-center gap-2">
        <span className="inline-flex items-center rounded-full bg-[#EFF6FF] px-3.5 py-1 text-xs font-bold text-[#1D4ED8] dark:bg-brand-50 dark:text-brand-500">
          Environment: {envLabel}
        </span>
        <span className="inline-flex items-center rounded-full bg-[#EFF6FF] px-3.5 py-1 text-xs font-bold text-[#1D4ED8] dark:bg-brand-50 dark:text-brand-500">
          Region: {regionLabel}
        </span>
        <span className="inline-flex items-center rounded-full bg-[#F1F5F9] px-3.5 py-1 text-xs font-bold text-ink-muted dark:bg-sunken">
          {health.data?.as_of ? (
            <>
              Live data · as of <DateTime value={health.data.as_of} />
            </>
          ) : (
            `${sourcesList.length} ${sourcesList.length === 1 ? "connection" : "connections"}`
          )}
        </span>
      </div>

      <AriaTabs selectedKey={tab} onSelectionChange={(k) => setTab(String(k) as ProvisioningTabId)}>
        <TabList
          aria-label="Provisioning"
          className="mb-5 flex flex-nowrap items-center gap-1 overflow-x-auto rounded-xl border border-border/70 bg-[#F1F5F9] p-1.5 dark:bg-sunken"
        >
          {tabs.map((t) => (
            <Tab
              key={t.id}
              id={t.id}
              className="flex shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg px-4 py-2 text-sm font-medium text-ink-muted outline-none transition-all hover:text-ink focus-visible:ring-2 focus-visible:ring-[#2563EB] selected:bg-surface selected:font-semibold selected:text-[#2563EB] selected:shadow-[0_1px_2px_rgba(15,23,42,0.08)] selected:ring-1 selected:ring-border/70 dark:selected:text-brand-500"
            >
              {t.label}
            </Tab>
          ))}
        </TabList>
        {tabs.map((t) => (
          <TabPanel key={t.id} id={t.id} className="outline-none">
            {t.content}
          </TabPanel>
        ))}
      </AriaTabs>

      <CreateSourceDialog isOpen={creating} onClose={() => setCreating(false)} />

      <Dialog
        isOpen={suspending !== null}
        onOpenChange={(o) => !o && cancelSuspend()}
        title="Suspend this provisioning source?"
        size="sm"
        role="alertdialog"
        footer={
          <>
            <Button variant="secondary" isDisabled={suspend.isPending} onPress={cancelSuspend}>
              Cancel
            </Button>
            <Button variant="danger" pending={suspend.isPending} onPress={() => suspending && suspend.mutate(suspending.source_id)}>
              Suspend source
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-sm text-ink-muted">
          <RiskBadge risk="R3" />
          <p>
            <strong className="text-ink"><UserText>{suspending?.display_name}</UserText></strong> stops at once: its SCIM requests are refused. Accounts it already
            provisioned stay as they are. You can resume it later; its OAuth client stays bound to it.
          </p>
          {suspend.error ? <ApiErrorView error={suspend.error} /> : null}
        </div>
      </Dialog>

      <Dialog
        isOpen={resuming !== null}
        onOpenChange={(o) => !o && closeResume()}
        title="Resume this provisioning source?"
        size="sm"
        role="alertdialog"
        footer={
          <>
            <Button variant="secondary" isDisabled={resume.isPending} onPress={() => closeResume()}>
              Cancel
            </Button>
            <Button pending={resume.isPending} onPress={() => resuming && resume.mutate({ id: resuming.source_id, approval })}>
              Resume source
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-sm text-ink-muted">
          <RiskBadge risk="R3" />
          <p>
            <strong className="text-ink"><UserText>{resuming?.display_name}</UserText></strong> can create, change and suspend its accounts again as soon as it is resumed. It needs a
            fresh passkey check, room for another source in your plan, and an active OAuth client.
          </p>
          <TextField
            label="Approval request ID (optional)"
            value={approval}
            onChange={setApproval}
            mono
            description="Needed when tenant policy requires a second administrator. The approval binds to the change “resume”."
          />
          {resume.error ? <SourceError error={resume.error} /> : null}
        </div>
      </Dialog>
    </div>
  );
}

function ProvisioningHeroHeader() {
  return (
    <header className="relative overflow-hidden rounded-2xl border border-border/80 bg-surface px-6 py-6 shadow-[0_1px_3px_rgba(15,23,42,0.04)] sm:px-8">
      <svg
        aria-hidden="true"
        viewBox="0 0 560 160"
        preserveAspectRatio="none"
        className="pointer-events-none absolute inset-y-0 end-0 h-full w-72 sm:w-[26rem] lg:w-[32rem]"
      >
        <defs>
          <linearGradient id="zid-provisioning-ribbon-a" x1="0%" y1="100%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#38BDF8" stopOpacity="0" />
            <stop offset="55%" stopColor="#38BDF8" stopOpacity="0.16" />
            <stop offset="100%" stopColor="#2563EB" stopOpacity="0.45" />
          </linearGradient>
          <linearGradient id="zid-provisioning-ribbon-b" x1="10%" y1="100%" x2="100%" y2="10%">
            <stop offset="0%" stopColor="#22D3EE" stopOpacity="0" />
            <stop offset="60%" stopColor="#06B6D4" stopOpacity="0.22" />
            <stop offset="100%" stopColor="#3B82F6" stopOpacity="0.55" />
          </linearGradient>
        </defs>
        <path d="M40 160 C 170 155, 340 120, 560 12 L 560 160 Z" fill="url(#zid-provisioning-ribbon-a)" />
        <path d="M120 160 C 260 142, 405 104, 560 28 L 560 66 C 415 124, 285 152, 165 160 Z" fill="url(#zid-provisioning-ribbon-b)" />
        <path d="M90 158 C 235 148, 395 106, 560 18" fill="none" stroke="#60A5FA" strokeOpacity="0.35" strokeWidth="1.5" />
      </svg>
      <div className="relative z-10 flex items-center gap-4 sm:gap-5">
        <span className="flex size-14 shrink-0 items-center justify-center rounded-2xl border border-[#DBEAFE] bg-white text-[#2563EB] shadow-[0_2px_8px_rgba(37,99,235,0.10)] dark:border-brand-200/40 dark:bg-raised dark:text-brand-500">
          <Download aria-hidden="true" className="size-7" />
        </span>
        <div className="min-w-0">
          <h1 className="font-serif text-[28px] font-bold leading-tight tracking-tight text-ink sm:text-[34px]">
            Provisioning (SCIM)
          </h1>
          <p className="mt-1 text-sm leading-relaxed text-ink-muted">
            Synchronize identity. Govern access. Prove lifecycle changes.
          </p>
        </div>
      </div>
    </header>
  );
}

function HealthTile({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-xl border border-border/80 bg-canvas/70 px-4 py-3">
      <div className="font-serif text-3xl font-bold leading-tight text-ink">{value}</div>
      <div className="mt-1 text-xs font-extrabold uppercase tracking-wide text-ink-muted">{label}</div>
    </div>
  );
}

function SourceStatePill({ status }: { status: string }) {
  if (status === "ACTIVE") {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-[#DCFCE7] px-3 py-1 text-xs font-bold text-[#15803D] dark:bg-emerald-950/60 dark:text-emerald-300">
        <Check aria-hidden="true" className="size-3.5" />
        Active
      </span>
    );
  }
  if (status === "SUSPENDED") {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-[#FEF3C7] px-3 py-1 text-xs font-bold text-[#B45309] dark:bg-amber-950/60 dark:text-amber-300">
        <AlertTriangle aria-hidden="true" className="size-3.5" />
        Quarantined
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-[#F1F5F9] px-3 py-1 text-xs font-bold text-[#475569] dark:bg-sunken dark:text-ink-muted">
      {status}
    </span>
  );
}
