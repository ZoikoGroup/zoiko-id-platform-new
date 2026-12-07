"use client";

import type { InventoryClaim, InventoryCredential, InventoryQuery, InventoryState } from "@zoiko/api-client";
import { Button, CursorPager, DataTable, DateTime, EmptyState, FilterBar, KeyValues, ListEmpty, SidePanel, StatusBadge, type Column } from "@zoiko/ui";
import { AlertTriangle, Ban, Check, CheckCircle2, KeyRound, PauseCircle, PlayCircle, Plus, XCircle } from "lucide-react";
import { useState } from "react";

import { useCellMutation, useCellQuery } from "@/lib/cell";

import { AdminQueryView, R3ActionDialog } from "../identity-providers/shared";
import { UPLOADS_KEY } from "./evidence";
import {
  CLAIMS,
  INVENTORY_KEY,
  PAGE_SIZE,
  STATES,
  checkLabel,
  issuerText,
  pageSummary,
  reasonText,
  shortDate,
  statusActions,
  utcClock,
} from "./inventory-logic";
import { RequestIssuanceDialog } from "./request-issuance";

type Change = "suspend" | "reinstate" | "revoke";

const CHANGE: Record<Change, { title: string; intent: string; reversibility: "reversible" | "irreversible"; icon: typeof Ban }> = {
  suspend: {
    title: "Suspend credential",
    intent: "The credential's status list entry is set to suspended. Verifiers checking status refuse it until it is reinstated.",
    reversibility: "reversible",
    icon: PauseCircle,
  },
  reinstate: { title: "Reinstate credential", intent: "The credential's status returns to valid, and verifiers accept it again.", reversibility: "reversible", icon: PlayCircle },
  revoke: {
    title: "Revoke credential",
    intent: "The credential is permanently revoked in its status list. It cannot be reinstated.",
    reversibility: "irreversible",
    icon: Ban,
  },
};

function Tile({ value, label }: { value: number | string; label: string }) {
  return (
    <div role="group" aria-label={label} className="rounded-xl border border-border/80 bg-canvas/70 px-4 py-3">
      <div className="tabular font-serif text-3xl font-bold leading-snug text-ink">{value}</div>
      <div className="mt-1 text-xs font-extrabold uppercase tracking-wide text-ink-muted">{label}</div>
    </div>
  );
}

function CredentialStatePill({ state }: { state: InventoryState }) {
  if (state === "ACTIVE") {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-[#DCFCE7] px-3 py-1 text-xs font-bold text-[#15803D] dark:bg-emerald-950/60 dark:text-emerald-300">
        <Check aria-hidden="true" className="size-3.5" />
        Active
      </span>
    );
  }
  if (state === "ATTENTION") {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-[#FEF3C7] px-3 py-1 text-xs font-bold text-[#B45309] dark:bg-amber-950/60 dark:text-amber-300">
        <AlertTriangle aria-hidden="true" className="size-3.5" />
        Review
      </span>
    );
  }
  if (state === "SUSPENDED") {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-[#FEF3C7] px-3 py-1 text-xs font-bold text-[#B45309] dark:bg-amber-950/60 dark:text-amber-300">
        <AlertTriangle aria-hidden="true" className="size-3.5" />
        Suspended
      </span>
    );
  }
  if (state === "REVOKED") {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-[#FEE2E2] px-3 py-1 text-xs font-bold text-[#B91C1C] dark:bg-red-950/60 dark:text-red-300">
        <AlertTriangle aria-hidden="true" className="size-3.5" />
        Revoked
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-[#F1F5F9] px-3 py-1 text-xs font-bold text-[#475569] dark:bg-sunken dark:text-ink-muted">
      <AlertTriangle aria-hidden="true" className="size-3.5" />
      Expired
    </span>
  );
}

/** Inventory of issued credentials: opaque references, claim category and an actionable state. No subject, document or raw claim is listed. */
export function CredentialInventory({ onViewEvidence }: { onViewEvidence: () => void }) {
  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [page, setPage] = useState(1);
  const [inspecting, setInspecting] = useState<string | null>(null);
  const [requesting, setRequesting] = useState(false);

  const query: InventoryQuery = {
    q: search.trim() || undefined,
    claim: (filters.claim as InventoryClaim) || undefined,
    state: (filters.state as InventoryState) || undefined,
    issuer: filters.issuer || undefined,
    page,
    page_size: PAGE_SIZE,
  };
  const inventory = useCellQuery([...INVENTORY_KEY, query], (api) => api.credentials.inventory(query));
  const uploads = useCellQuery(UPLOADS_KEY, (api) => api.uploads.list());
  const evidenceCount = uploads.data ? uploads.data.items.filter((u) => u.state === "READY").length : null;
  const filtered = Boolean(query.q || query.claim || query.state || query.issuer);

  const columns: Column<InventoryCredential>[] = [
    { key: "credential", header: "Credential", pinned: true, sortValue: (c) => c.credential_ref, render: (c) => <span className="font-mono text-sm font-semibold text-ink">{c.credential_ref}</span> },
    { key: "claim", header: "Claim", sortValue: (c) => c.claim_category, render: (c) => c.claim_category },
    { key: "state", header: "State", sortValue: (c) => c.state, render: (c) => <CredentialStatePill state={c.state} /> },
    { key: "expiry", header: "Expiry", sortValue: (c) => c.expires_at ?? "", render: (c) => shortDate(c.expires_at) ?? <span className="text-ink-subtle">—</span> },
    {
      key: "issuer",
      header: "Issuer",
      sortValue: (c) => issuerText(c),
      render: (c) => (
        <span className="block max-w-56 truncate" title={c.issuer_identifier}>
          {issuerText(c)}
        </span>
      ),
    },
    {
      key: "action",
      header: "Action",
      align: "end",
      render: (c) => (
        <Button size="sm" variant="secondary" onPress={() => setInspecting(c.credential_ref)} aria-label={`Inspect ${c.credential_ref}`}>
          Inspect
        </Button>
      ),
    },
  ];

  return (
    <>
      <section className="overflow-hidden rounded-2xl border border-border/90 bg-surface shadow-[0_2px_8px_rgba(7,20,38,0.05)]">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-border/80 bg-surface px-6 py-4">
          <div className="flex min-w-0 items-center gap-3.5">
            <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-[#EFF6FF] text-[#2563EB] dark:bg-brand-50 dark:text-brand-500">
              <KeyRound aria-hidden="true" className="size-5" />
            </span>
            <div className="min-w-0">
              <h2 className="font-serif text-xl font-bold leading-snug text-ink sm:text-2xl">Credential inventory</h2>
              <p className="mt-0.5 text-sm text-ink-muted">
                A valid signature is not proof of current status, trust or sufficiency for a purpose.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button icon={<Plus aria-hidden className="size-4" />} onPress={() => setRequesting(true)}>
              Request issuance
            </Button>
            <Button variant="secondary" onPress={onViewEvidence}>
              View evidence
            </Button>
          </div>
        </div>

        <div className="space-y-2.5 px-6 pb-2 pt-5">
          <div className="grid gap-3 sm:grid-cols-3">
            <Tile value={inventory.data?.summary.active ?? "—"} label="Active" />
            <Tile value={inventory.data?.summary.attention ?? "—"} label="Attention" />
            <Tile value={evidenceCount ?? "—"} label="Evidence" />
          </div>
          <p className="text-xs text-ink-muted">
            {inventory.data
              ? `${inventory.data.synthetic ? "Sandbox · " : ""}${inventory.data.synthetic ? "as of" : "As of"} ${utcClock(inventory.data.summary.as_of)}.${inventory.data.synthetic ? " Sample values." : ""}`
              : "Reading the inventory…"}
          </p>
        </div>

        <div className="border-b border-border/80 px-6 py-4">
          <FilterBar
            search={search}
            onSearch={(v) => {
              setSearch(v);
              setPage(1);
            }}
            searchLabel="Search by opaque ID"
            filters={[
              { id: "claim", label: "Type", options: CLAIMS.map((c) => ({ id: c, label: c })) },
              { id: "state", label: "Status", options: STATES.map((s) => ({ id: s, label: s.charAt(0) + s.slice(1).toLowerCase() })) },
              {
                id: "issuer",
                label: "Issuer",
                options: (inventory.data?.facets.issuers ?? []).map((i) => ({ id: i, label: i })),
              },
            ]}
            values={filters}
            onChange={(v) => {
              setFilters(v);
              setPage(1);
            }}
          />
        </div>

        <AdminQueryView query={inventory}>
          {(data) => (
            <DataTable
              caption="Credential inventory"
              columns={columns}
              rows={data.items}
              rowKey={(c) => c.credential_ref}
              empty={
                filtered ? (
                  <ListEmpty
                    reason="filtered"
                    noun="credentials"
                    onClearFilters={() => {
                      setSearch("");
                      setFilters({});
                      setPage(1);
                    }}
                  />
                ) : (
                  <EmptyState icon={KeyRound} title="No credentials issued">
                    Credentials appear here once a wallet obtains one from an active configuration.
                  </EmptyState>
                )
              }
              footer={
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-muted">
                    <span>No raw documents or personal identifiers in the list</span>
                    <span>
                      {data.matched} {data.synthetic ? "synthetic " : ""}
                      {data.matched === 1 ? "record" : "records"}
                    </span>
                    <span>{data.page_size} per page</span>
                  </div>
                  {data.matched > data.page_size ? (
                    <CursorPager
                      summary={pageSummary(data.matched, data.page, data.page_size)}
                      hasPrevious={data.page > 1}
                      hasNext={data.page * data.page_size < data.matched}
                      onPrevious={() => setPage((p) => Math.max(1, p - 1))}
                      onNext={() => setPage((p) => p + 1)}
                    />
                  ) : null}
                  {data.capped ? <p className="text-xs text-ink-muted">Showing the most recent 500 credentials.</p> : null}
                </div>
              }
            />
          )}
        </AdminQueryView>
      </section>

      {inspecting ? <InspectPanel credentialRef={inspecting} onClose={() => setInspecting(null)} /> : null}
      {requesting ? <RequestIssuanceDialog onClose={() => setRequesting(false)} /> : null}
    </>
  );
}

function InspectPanel({ credentialRef, onClose }: { credentialRef: string; onClose: () => void }) {
  const detail = useCellQuery([...INVENTORY_KEY, "inspect", credentialRef], (api) => api.credentials.inspect(credentialRef));
  const [change, setChange] = useState<Change | null>(null);

  const apply = useCellMutation(
    (api, v: { change: Change; id: string }) =>
      v.change === "suspend" ? api.credentials.suspend(v.id) : v.change === "reinstate" ? api.credentials.reinstate(v.id) : api.credentials.revoke(v.id),
    { invalidate: [INVENTORY_KEY], success: (r) => `Credential is now ${r.status.toLowerCase()}` },
  );

  return (
    <SidePanel isOpen onOpenChange={(o) => !o && onClose()} title={<span className="font-mono">{credentialRef}</span>} subtitle="Why this credential is, or is not, sufficient">
      <AdminQueryView query={detail}>
        {(d) => (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge state={d.state} kind="Credential state" />
              <span className="text-sm text-ink-muted">{d.claim_category} claim</span>
            </div>
            {d.reasons.length ? (
              <ul className="space-y-1 rounded-lg border border-warn-border bg-warn-soft p-3 text-sm text-ink">
                {d.reasons.map((r) => (
                  <li key={r}>{reasonText(r)}</li>
                ))}
              </ul>
            ) : null}
            <ul aria-label="Sufficiency checks" className="space-y-2 text-sm">
              {d.checks.map((c) => (
                <li key={c.check} className="flex items-start gap-2">
                  {c.ok ? <CheckCircle2 aria-label="Passed" className="mt-0.5 size-4 text-ok-fg" /> : <XCircle aria-label="Not met" className="mt-0.5 size-4 text-danger-fg" />}
                  <span>{checkLabel(c.check)}</span>
                </li>
              ))}
            </ul>
            <KeyValues
              columns={1}
              items={[
                ["Type", <span key="t" className="break-all font-mono text-xs">{d.credential_type}</span>],
                ["Format", <span key="f" className="font-mono text-xs">{d.format}</span>],
                ["Issuer", <span key="i" className="break-all text-sm">{issuerText(d)}</span>],
                ["Issued", <DateTime key="is" value={d.issued_at} />],
                ["Expires", d.expires_at ? <DateTime key="e" value={d.expires_at} /> : "No expiry"],
              ]}
            />
            {statusActions(d).length ? (
              <div className="flex flex-wrap gap-2 border-t border-border pt-4">
                {statusActions(d).map((a) => {
                  const Icon = CHANGE[a].icon;
                  return (
                    <Button key={a} variant={a === "revoke" ? "danger" : "secondary"} icon={<Icon aria-hidden className="size-4" />} onPress={() => setChange(a)}>
                      {a.charAt(0).toUpperCase() + a.slice(1)}
                    </Button>
                  );
                })}
              </div>
            ) : null}
            {change ? (
              <R3ActionDialog
                isOpen
                onClose={() => setChange(null)}
                title={CHANGE[change].title}
                intent={<p>{CHANGE[change].intent}</p>}
                scope={[
                  ["Credential", <span key="c" className="font-mono text-xs">{d.credential_ref}</span>],
                  ["Claim", d.claim_category],
                  ["Current status", <StatusBadge key="s" state={d.status} kind="Credential status" />],
                ]}
                reversibility={CHANGE[change].reversibility}
                commitLabel={CHANGE[change].title}
                run={async () => {
                  const r = await apply.mutateAsync({ change, id: d.credential_id });
                  return { outcome: r.status, objectId: d.credential_ref };
                }}
              />
            ) : null}
          </div>
        )}
      </AdminQueryView>
    </SidePanel>
  );
}
