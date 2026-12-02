"use client";

import type { DomainMethod, TenantDomain } from "@zoiko/api-client";
import {
  Banner,
  Button,
  Card,
  Code,
  DataTable,
  DateTime,
  Dialog,
  EmptyState,
  PageHeader,
  RadioCards,
  RelativeTime,
  StatusBadge,
  TextField,
  type Column,
} from "@zoiko/ui";
import { Check, Copy, Globe, Plus, RefreshCw, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useState, type ReactNode } from "react";

import { ApiErrorView, QueryView, useCellMutation, useCellQuery } from "@/lib/cell";

import { DOMAINS_KEY, GATES_KEY, LIFECYCLE, gateLabel, lifecycleIndex, useTenant } from "./shared";
import { useCompanyCheck } from "./use-company-check";

/** Consumer mail domains are never an enterprise domain (OVERLAY-001 §5); the cell refuses them too. */
const CONSUMER = /^(gmail|googlemail|outlook|hotmail|live|yahoo|icloud|me|aol|proton|protonmail|gmx|yandex|mail)\.[a-z.]+$/i;
const DOMAIN = /^(?=.{3,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;

function CopyValue({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div>
      <div className="mb-1 text-xs font-medium text-ink-muted">{label}</div>
      <div className="flex items-stretch gap-2">
        <code className="min-w-0 flex-1 overflow-x-auto rounded-control border border-border-strong bg-canvas px-3 py-2 font-mono text-xs text-ink">
          {value}
        </code>
        <Button
          variant="secondary"
          size="sm"
          onPress={() => void navigator.clipboard?.writeText(value).then(() => setCopied(true))}
          icon={copied ? <Check aria-hidden className="size-4 text-ok-fg" /> : <Copy aria-hidden className="size-4" />}
        >
          {copied ? "Copied" : "Copy"}
        </Button>
      </div>
    </div>
  );
}

/** What to publish so the cell can see the company controls the domain. */
function Challenge({ domain }: { domain: TenantDomain }) {
  const p = domain.publish;
  if (!p) return null;
  return (
    <div className="space-y-3">
      {domain.method === "DNS_TXT" ? (
        <>
          <p className="text-sm text-ink-muted">Add this TXT record at your DNS provider, then choose Verify. DNS changes can take a few minutes.</p>
          <CopyValue label="Record type" value={p.record_type ?? "TXT"} />
          <CopyValue label="Name / host" value={p.name ?? ""} />
          <CopyValue label="Value" value={p.value ?? ""} />
        </>
      ) : (
        <>
          <p className="text-sm text-ink-muted">Serve this text at exactly this HTTPS address (valid certificate, no redirects), then choose Verify.</p>
          <CopyValue label="URL" value={p.url ?? ""} />
          <CopyValue label="Response body" value={p.body ?? ""} />
        </>
      )}
      <p className="text-xs text-ink-muted">
        The challenge expires <DateTime value={domain.expires_at} />. Proving control of a domain does not prove who the company is; that comes from
        the register.
      </p>
    </div>
  );
}

function AddDomain({ onClose }: { onClose: () => void }) {
  const [domain, setDomain] = useState("");
  const [method, setMethod] = useState<DomainMethod>("DNS_TXT");
  const [added, setAdded] = useState<TenantDomain | null>(null);
  const add = useCellMutation((api, v: { domain: string; method: DomainMethod }) => api.tenant.addDomain(v.domain, v.method), {
    invalidate: [DOMAINS_KEY],
    onSuccess: (d) => setAdded(d),
  });
  const d = domain.trim().toLowerCase();
  const problem = !d ? null : !DOMAIN.test(d) ? "Enter a domain such as example.com." : CONSUMER.test(d) ? "Public e-mail domains cannot be claimed." : null;
  return (
    <Dialog
      isOpen
      onOpenChange={(o) => !o && !add.isPending && onClose()}
      title={added ? `Verify ${added.domain}` : "Add a company domain"}
      description={added ? undefined : "Prove your company controls a domain. Verified domains route your people to this workspace."}
      size="lg"
      footer={
        added ? (
          <Button onPress={onClose}>Done</Button>
        ) : (
          <>
            <Button variant="secondary" isDisabled={add.isPending} onPress={onClose}>
              Cancel
            </Button>
            <Button pending={add.isPending} isDisabled={!d || !!problem} onPress={() => add.mutate({ domain: d, method })}>
              Add domain
            </Button>
          </>
        )
      }
    >
      {added ? (
        <Challenge domain={added} />
      ) : (
        <div className="space-y-4">
          <TextField label="Domain" isRequired mono value={domain} onChange={setDomain} placeholder="example.com" errorMessage={problem ?? undefined} />
          <RadioCards
            label="How to prove control"
            value={method}
            onChange={(v) => setMethod(v as DomainMethod)}
            columns={2}
            options={[
              { id: "DNS_TXT", label: "DNS TXT record", description: "Recommended. Add one record at your DNS provider." },
              { id: "HTTPS_WELL_KNOWN", label: "HTTPS file", description: "Serve a token at a well-known path on the domain." },
            ]}
          />
          {add.error ? <ApiErrorView error={add.error} title="The domain was not added" /> : null}
        </div>
      )}
    </Dialog>
  );
}

/** Domain verification (OVERLAY-001 §5): DNS TXT or HTTPS challenge, re-verified periodically. */
export function DomainsPage() {
  const domains = useCellQuery(DOMAINS_KEY, (api) => api.tenant.domains());
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState<TenantDomain | null>(null);
  const tenant = useTenant();
  const gates = useCellQuery(GATES_KEY, (api) => api.onboarding.gates());
  const apps = useCellQuery(["integration", "applications"], (api) => api.integration.applications());
  const company = useCompanyCheck();
  const verify = useCellMutation((api, id: string) => api.tenant.verifyDomain(id), {
    invalidate: [DOMAINS_KEY, GATES_KEY],
    success: (d) => (d.status === "VERIFIED" ? `${d.domain} verified` : `${d.domain} not verified yet`),
  });
  const revoke = useCellMutation((api, id: string) => api.tenant.revokeDomain(id), { invalidate: [DOMAINS_KEY, GATES_KEY], success: "Domain removed" });

  const columns: Column<TenantDomain>[] = [
    { key: "domain", header: "Domain", pinned: true, render: (d) => <span className="font-mono text-sm">{d.domain}</span>, sortValue: (d) => d.domain },
    { key: "status", header: "Status", render: (d) => <StatusBadge state={d.status} kind="Domain" size="xs" />, sortValue: (d) => d.status },
    { key: "method", header: "Method", render: (d) => (d.method === "DNS_TXT" ? "DNS TXT" : "HTTPS file") },
    { key: "verified", header: "Verified", render: (d) => <RelativeTime value={d.verified_at} /> },
    { key: "reverify", header: "Re-check due", render: (d) => <RelativeTime value={d.reverify_due_at} /> },
    {
      key: "actions",
      header: "",
      align: "end",
      render: (d) => (
        <div className="flex justify-end gap-2">
          {d.status === "PENDING" ? (
            <>
              <Button size="sm" variant="secondary" onPress={() => setOpen(d)}>
                Instructions
              </Button>
              <Button size="sm" pending={verify.isPending && verify.variables === d.domain_id} onPress={() => verify.mutate(d.domain_id)}>
                Verify
              </Button>
            </>
          ) : null}
          {d.status === "STALE" || d.status === "EXPIRED" ? (
            <Button size="sm" variant="secondary" icon={<RefreshCw aria-hidden className="size-4" />} onPress={() => setAdding(true)}>
              Prove again
            </Button>
          ) : null}
          {d.status !== "REVOKED" ? (
            <Button size="sm" variant="ghost" pending={revoke.isPending && revoke.variables === d.domain_id} onPress={() => revoke.mutate(d.domain_id)}>
              Remove
            </Button>
          ) : null}
        </div>
      ),
    },
  ];

  const list = domains.data?.items ?? [];
  const verifiedCount = list.filter((d) => d.status === "VERIFIED").length;
  const failing = (gates.data?.gates ?? []).filter((g) => g.blocking && g.status !== "PASS");
  const firstGate = failing.find((g) => g.gate_id.toLowerCase().includes("domain")) ?? failing[0];
  const at = lifecycleIndex(tenant.data?.status);
  const stage = at >= 0 ? (LIFECYCLE[at]?.label ?? "") : (tenant.data?.status ?? "").replace(/_/g, " ").toLowerCase().replace(/^./, (c) => c.toUpperCase());
  const liveApps = (apps.data?.items ?? []).filter((x) => x.status !== "RETIRED").length;
  const loaded = domains.isSuccess;

  return (
    <div className="space-y-4">
      <PageHeader
        icon={Globe}
        title="Domains"
        description="Company domain verification and onboarding readiness. People signing in with a verified domain are routed to this workspace."
        actions={
          <Button icon={<Plus aria-hidden className="size-4" />} onPress={() => setAdding(true)}>
            Add domain
          </Button>
        }
      />
      {verify.error ? <ApiErrorView error={verify.error} title="The domain was not verified" /> : null}
      {revoke.error ? <ApiErrorView error={revoke.error} title="The domain was not removed" /> : null}
      {loaded && verifiedCount === 0 ? (
        <Banner tone="danger" title="Domain verification: action required" icon={TriangleAlert}>
          Verify at least one company domain to clear the onboarding blocker.
        </Banner>
      ) : null}
      <div className="grid gap-3 sm:grid-cols-3 sm:gap-4">
        <Fact label="Verified domains" note={loaded ? `of ${list.length} registered` : undefined}>
          {loaded ? verifiedCount : "—"}
        </Fact>
        <Fact label="Blocking gates" note={firstGate ? gateLabel(firstGate.gate_id) : gates.isSuccess ? "None" : undefined} danger={failing.length > 0}>
          {gates.isSuccess ? failing.length : "—"}
        </Fact>
        <Fact label="Current stage" accent>
          {stage || "—"}
        </Fact>
      </div>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <Card padded={false} title="Company domains">
          <QueryView query={domains}>
            {(r) =>
              r.items.length ? (
                <DataTable caption="Company domains" columns={columns} rows={r.items} rowKey={(d) => d.domain_id} />
              ) : (
                <EmptyState
                  title="No domains yet"
                  icon={Globe}
                  action={
                    <Button icon={<Plus aria-hidden className="size-4" />} onPress={() => setAdding(true)}>
                      Add domain
                    </Button>
                  }
                >
                  Verify at least one company domain to finish configuring the workspace.
                </EmptyState>
              )
            }
          </QueryView>
        </Card>
        <div className="space-y-4">
          <Card title="Verification guidance">
            <div className="space-y-3 text-sm">
              <div>
                <p className="font-semibold text-ink">DNS TXT record</p>
                <p className="text-ink-muted">Recommended. Add one TXT record at your DNS provider, then choose Verify.</p>
              </div>
              <div>
                <p className="font-semibold text-ink">HTTPS file</p>
                <p className="text-ink-muted">Serve a token at a well-known path on the domain, over valid HTTPS with no redirects.</p>
              </div>
            </div>
          </Card>
          <Card title="Related setup" padded={false}>
            <ul className="divide-y divide-border text-sm">
              <Related href="/admin/company-verification" label="Company verification" pending={company.pending} done={company.check.verified} />
              <Related href="/admin/applications" label="Applications" pending={apps.isPending} done={liveApps > 0} doneText={`${liveApps} registered`} todoText="None yet" />
              <Related href="/admin/onboarding" label="Onboarding" pending={tenant.isPending} done={tenant.data?.status === "ACTIVE"} doneText="Live" todoText={stage || "In progress"} />
            </ul>
          </Card>
        </div>
      </div>
      <Banner tone="info" title="Good to know">
        Public e-mail domains (gmail.com, outlook.com and similar) cannot be claimed. Domains are re-checked periodically; if the proof disappears
        the domain becomes <Code>STALE</Code> and must be proved again.
      </Banner>
      {adding ? <AddDomain onClose={() => setAdding(false)} /> : null}
      {open ? (
        <Dialog isOpen onOpenChange={(o) => !o && setOpen(null)} title={`Verify ${open.domain}`} size="lg" footer={<Button onPress={() => setOpen(null)}>Close</Button>}>
          <Challenge domain={open} />
        </Dialog>
      ) : null}
    </div>
  );
}

function Fact({ label, note, children, danger, accent }: { label: string; note?: ReactNode; children: ReactNode; danger?: boolean; accent?: boolean }) {
  return (
    <div className="rounded-card border border-border bg-surface px-4 py-3 shadow-card">
      <p className="text-sm font-semibold text-ink-muted">{label}</p>
      <p className="mt-1 flex flex-wrap items-baseline gap-x-3">
        <span className={`text-3xl font-semibold leading-tight ${danger ? "text-danger-fg" : accent ? "text-brand-600" : "text-ink"}`}>{children}</span>
        {note ? <span className="text-sm text-ink-muted">{note}</span> : null}
      </p>
    </div>
  );
}

function Related({ href, label, done, pending, doneText = "Completed", todoText = "To do" }: { href: string; label: string; done: boolean; pending?: boolean; doneText?: string; todoText?: string }) {
  return (
    <li>
      <Link href={href} className="flex items-center justify-between gap-3 px-4 py-3 outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-500">
        <span className="text-ink">{label}</span>
        {pending ? (
          <span className="text-xs text-ink-subtle">Checking…</span>
        ) : (
          <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold ${done ? "bg-ok-bg text-ok-fg" : "bg-info-bg text-info-fg"}`}>
            {done ? <Check aria-hidden className="size-3.5" /> : null}
            {done ? doneText : todoText}
          </span>
        )}
      </Link>
    </li>
  );
}
