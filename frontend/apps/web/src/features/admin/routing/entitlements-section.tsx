"use client";

import type { ProviderEntitlement, ProviderImpact, ProviderRouteOut } from "@zoiko/api-client";
import { Badge, Banner, Button, Card, DataTable, TextField, type Column } from "@zoiko/ui";
import { useState } from "react";

import { QueryView, useCellMutation, useCellQuery } from "@/lib/cell";

const KEY = ["admin", "routing", "provider-entitlements"];
const list = (v: string) => [...new Set(v.split(/[\s,]+/).map((x) => x.trim()).filter(Boolean))];
const err = (e: unknown) => String((e as Error)?.message ?? e);
const TONE: Record<string, "ok" | "warn" | "danger" | "neutral"> = { ACTIVE: "ok", SUSPENDED: "warn", REVOKED: "danger", EXPIRED: "neutral" };
const SLUG = /^[a-z0-9][a-z0-9_.-]{1,62}$/;

/** What each provider may be used for, by service, country, purpose and region. Registering scope does not make a provider usable: no contract, credential or adapter is held here, and revoked is final. */
export function EntitlementsSection() {
  const q = useCellQuery(KEY, (api) => api.verifyApi.providerEntitlements());
  const [open, setOpen] = useState<ProviderEntitlement | null>(null);
  const [reason, setReason] = useState("");
  const [impact, setImpact] = useState<ProviderImpact | null>(null);
  const change = useCellMutation((api, v: { e: ProviderEntitlement; op: "suspend" | "revoke" }) => api.verifyApi.providerEntitlementChange(v.e.provider_id, v.e.service_code, v.op, reason.trim()), {
    invalidate: [KEY as never],
    success: "Recorded",
    onSuccess: () => { setReason(""); setImpact(null); },
  });
  const look = useCellMutation((api, e: ProviderEntitlement) => api.verifyApi.providerImpact(e.provider_id, e.service_code), { onSuccess: (d: ProviderImpact) => setImpact(d) });
  const columns: Column<ProviderEntitlement>[] = [
    { key: "p", header: "Provider", pinned: true, render: (e) => <span className="font-medium">{e.provider_id}</span>, sortValue: (e) => e.provider_id },
    { key: "s", header: "Service", render: (e) => e.service_code },
    { key: "c", header: "Countries", render: (e) => e.countries.join(", ") },
    { key: "pu", header: "Purposes", render: (e) => e.purposes.join(", ") },
    { key: "r", header: "Regions", render: (e) => e.processing_regions.join(", ") },
    { key: "v", header: "Valid", render: (e) => `${e.valid_from} to ${e.valid_until ?? "no end"}` },
    { key: "st", header: "State", render: (e) => <Badge tone={TONE[e.status] ?? "neutral"}>{e.status.toLowerCase()}</Badge> },
  ];
  return (
    <div className="space-y-4">
      <Banner tone="info" title="Scope only">Recording an entitlement says what a provider may be used for. It is not a contract, holds no credential and does not make a provider usable. An expired, suspended or revoked entitlement disables its path on its own. Revoked is final: a new period is a new record.</Banner>
      <QueryView query={q}>
        {(d) => (
          <DataTable caption="Provider entitlements" columns={columns} rows={d.entitlements} rowKey={(e) => e.entitlement_id} onRowAction={(e) => { setOpen(e); setImpact(null); }} selectedKey={open?.entitlement_id ?? null} empty="None recorded yet." />
        )}
      </QueryView>
      {open && open.status !== "REVOKED" ? (
        <Card title={`${open.provider_id}: ${open.service_code}`} description="Look at what withdrawing it would do before you suspend or revoke it.">
          <div className="space-y-3">
            <Button variant="secondary" pending={look.isPending} onPress={() => look.mutate(open)}>Show the impact</Button>
            {impact ? (
              <div className="text-sm">
                <p>{Object.entries(impact.summary).map(([k, v]) => `${v} ${k.toLowerCase()}`).join(", ") || "No scope would change."}</p>
                <ul className="mt-1 list-disc pl-5">
                  {impact.scopes.slice(0, 30).map((s) => (
                    <li key={`${s.country}-${s.purpose}-${s.processing_region}`}>{s.country}, {s.purpose}, {s.processing_region}: {s.outcome.toLowerCase()}{s.replacement_provider_id ? ` (to ${s.replacement_provider_id})` : ""}</li>
                  ))}
                </ul>
                <p className="mt-1 text-xs text-ink-muted">{impact.limitations[impact.limitations.length - 1]}</p>
              </div>
            ) : null}
            <TextField label="Reason (3 to 200 characters)" value={reason} onChange={setReason} />
            <div className="flex gap-2">
              {open.status === "ACTIVE" ? <Button variant="secondary" isDisabled={reason.trim().length < 3} onPress={() => change.mutate({ e: open, op: "suspend" })}>Suspend</Button> : null}
              <Button isDisabled={reason.trim().length < 3} onPress={() => change.mutate({ e: open, op: "revoke" })}>Revoke for good</Button>
            </div>
            {[look, change].map((m, i) => (m.error ? <Banner key={i} tone="danger" title="Not done">{err(m.error)}</Banner> : null))}
          </div>
        </Card>
      ) : null}
      <RecordForm />
      <DryRun />
    </div>
  );
}

function RecordForm() {
  const [f, setF] = useState({ provider: "", service: "", countries: "", purposes: "", regions: "", from: new Date().toISOString().slice(0, 10), until: "", assurance: "3" });
  const set = (k: keyof typeof f) => (v: string) => setF((o) => ({ ...o, [k]: v }));
  const countries = list(f.countries).map((c) => c.toUpperCase());
  const a = Number(f.assurance);
  const bad =
    !SLUG.test(f.provider) || !SLUG.test(f.service) || countries.length === 0 || !countries.every((c) => /^[A-Z]{2}$/.test(c)) ||
    list(f.purposes).length === 0 || !list(f.purposes).every((p) => SLUG.test(p)) || list(f.regions).length === 0 || !list(f.regions).every((p) => SLUG.test(p)) ||
    !/^\d{4}-\d{2}-\d{2}$/.test(f.from) || !Number.isInteger(a) || a < 0 || a > 10;
  const record = useCellMutation<void, unknown>(
    (api) => api.verifyApi.providerEntitlementRecord(f.provider, { service_code: f.service, countries, purposes: list(f.purposes), processing_regions: list(f.regions), valid_from: f.from, valid_until: f.until || null, assurance: a }),
    { invalidate: [KEY as never], success: "Recorded" },
  );
  return (
    <Card title="Record an entitlement" description="Lower-case identifiers (letters, digits, dot, dash, underscore). Countries are two-letter codes. One live entitlement per provider and service.">
      <div className="grid gap-3 sm:grid-cols-3">
        <TextField label="Provider" value={f.provider} onChange={set("provider")} />
        <TextField label="Service" value={f.service} onChange={set("service")} />
        <TextField label="Assurance (0 to 10)" value={f.assurance} onChange={set("assurance")} />
        <TextField label="Countries (GB, DE)" value={f.countries} onChange={set("countries")} />
        <TextField label="Purposes" value={f.purposes} onChange={set("purposes")} />
        <TextField label="Processing regions" value={f.regions} onChange={set("regions")} />
        <TextField label="Valid from (YYYY-MM-DD)" value={f.from} onChange={set("from")} />
        <TextField label="Valid until (optional)" value={f.until} onChange={set("until")} />
      </div>
      <div className="mt-3"><Button isDisabled={bad} pending={record.isPending} onPress={() => record.mutate()}>Record</Button></div>
      {record.error ? <Banner tone="danger" title="Not recorded">{err(record.error)}</Banner> : null}
    </Card>
  );
}

function DryRun() {
  const [f, setF] = useState({ country: "", service: "", purpose: "", region: "", assurance: "0" });
  const set = (k: keyof typeof f) => (v: string) => setF((o) => ({ ...o, [k]: v }));
  const [out, setOut] = useState<ProviderRouteOut | null>(null);
  const a = Number(f.assurance);
  const bad = !/^[A-Za-z]{2}$/.test(f.country) || !SLUG.test(f.service) || !SLUG.test(f.purpose) || !SLUG.test(f.region) || !Number.isInteger(a) || a < 0 || a > 10;
  const run = useCellMutation<void, ProviderRouteOut>((api) => api.verifyApi.providerRouteDryRun({ country: f.country.toUpperCase(), service_code: f.service, purpose: f.purpose, processing_region: f.region, required_assurance: a }), { onSuccess: setOut });
  return (
    <Card title="Which provider would be used?" description="A dry run. It changes nothing and says why every other provider would not be used.">
      <div className="grid gap-3 sm:grid-cols-5">
        <TextField label="Country" value={f.country} onChange={set("country")} />
        <TextField label="Service" value={f.service} onChange={set("service")} />
        <TextField label="Purpose" value={f.purpose} onChange={set("purpose")} />
        <TextField label="Region" value={f.region} onChange={set("region")} />
        <TextField label="Assurance needed" value={f.assurance} onChange={set("assurance")} />
      </div>
      <div className="mt-3"><Button variant="secondary" isDisabled={bad} pending={run.isPending} onPress={() => run.mutate()}>Run</Button></div>
      {out ? (
        <div className="mt-3 text-sm">
          <p className="font-medium">{out.provider_id ? `Would use ${out.provider_id}` : `No provider could be used: ${out.refusals.join(", ").toLowerCase().replaceAll("_", " ") || "none qualifies"}`}</p>
          <ul className="mt-1 list-disc pl-5">
            {Object.entries(out.considered).map(([p, why]) => <li key={p}>{p}: {why.length ? why.join(", ").toLowerCase().replaceAll("_", " ") : "eligible"}</li>)}
          </ul>
        </div>
      ) : null}
      {run.error ? <Banner tone="danger" title="Not run">{err(run.error)}</Banner> : null}
    </Card>
  );
}
