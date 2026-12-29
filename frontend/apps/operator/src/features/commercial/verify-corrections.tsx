"use client";

import type { CorrectionApplication, CorrectionItem, CorrectionKind } from "@zoiko/api-client";
import { Badge, Banner, Button, Card, DateTime, Dialog, EmptyState, Select, TextField } from "@zoiko/ui";
import { ClipboardCheck } from "lucide-react";
import { useState } from "react";

import { ApiErrorView, useCellMutation, useCellQuery } from "@/lib/op";

import { COMMERCIAL_KEY } from "./keys";

const KEY = [...COMMERCIAL_KEY, "verify-corrections"];

const KINDS: { id: CorrectionKind; label: string }[] = [
  { id: "IDENTITY_CASE", label: "Identity check" },
  { id: "PASS", label: "Pass" },
  { id: "CREDENTIAL", label: "Credential" },
  { id: "OTHER", label: "Something else" },
];

const words = (outcome: string | null) => (outcome ?? "").replaceAll("_", " ");

function CloseDialog({ item, onClose }: { item: CorrectionItem; onClose: () => void }) {
  const [resolution, setResolution] = useState("");
  const close = useCellMutation(
    (api) => api.commercial.verifyCorrectionClose({ tenant_id: item.tenant_id, kind: item.kind, reference: item.reference, revision: item.revision, resolution: resolution.trim() }),
    { invalidate: [KEY], success: "Recorded", onSuccess: onClose },
  );
  return (
    <Dialog
      isOpen
      onOpenChange={(open) => !open && !close.isPending && onClose()}
      title="Record what was done"
      description="This takes the item off the list and keeps your name, the time and your note. It does not change the result, and it does not add or remove anyone's access."
      footer={
        <>
          <Button variant="secondary" isDisabled={close.isPending} onPress={onClose}>
            Cancel
          </Button>
          <Button pending={close.isPending} isDisabled={resolution.trim().length < 10} onPress={() => close.mutate(undefined)}>
            Close item
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <TextField label="What was done (at least 10 characters)" value={resolution} onChange={setResolution} />
        {close.error ? <ApiErrorView error={close.error} title="Nothing was changed" /> : null}
      </div>
    </Dialog>
  );
}

function AddForm({ companies }: { companies: { tenant_id: string; company: string }[] }) {
  const [tenant, setTenant] = useState("");
  const [kind, setKind] = useState<CorrectionKind>("IDENTITY_CASE");
  const [reference, setReference] = useState("");
  const [what, setWhat] = useState("");
  const add = useCellMutation((api) => api.commercial.verifyCorrectionAdd({ tenant_id: tenant, kind, reference: reference.trim(), what: what.trim() }), {
    invalidate: [KEY],
    success: "Added to the list",
    onSuccess: () => {
      setReference("");
      setWhat("");
    },
  });
  return (
    <Card className="space-y-3 p-4">
      <h3 className="text-sm font-semibold">Add a correction by hand</h3>
      <p className="text-sm text-ink-muted">For corrections this list cannot find by itself: an identity check, a Pass or a credential.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Select label="Company" value={tenant} onChange={setTenant} options={companies.map((c) => ({ id: c.tenant_id, label: c.company }))} />
        <Select label="What was corrected" value={kind} onChange={(v) => setKind(v as CorrectionKind)} options={KINDS} />
        <TextField label="Reference" value={reference} onChange={setReference} mono />
        <TextField label="What changed (no personal details)" value={what} onChange={setWhat} />
      </div>
      <Button size="sm" pending={add.isPending} isDisabled={!tenant || !reference.trim() || what.trim().length < 3} onPress={() => add.mutate(undefined)}>
        Add
      </Button>
      {add.error ? <ApiErrorView error={add.error} title="Nothing was added" /> : null}
    </Card>
  );
}

function Deadline({ app }: { app: CorrectionApplication }) {
  const [hours, setHours] = useState(app.confirm_within_hours ? String(app.confirm_within_hours) : "");
  const [contract, setContract] = useState(app.contract_ref ?? "");
  const save = useCellMutation((api) => api.commercial.verifyReceiptDeadline(app.tenant_id, app.application_id, { confirm_within_hours: Number(hours), contract_ref: contract.trim() }), {
    invalidate: [KEY],
    success: `Deadline saved for ${app.name}`,
  });
  const valid = /^\d+$/.test(hours) && Number(hours) >= 1 && Number(hours) <= 2160 && contract.trim().length >= 3;
  return (
    <li className="space-y-2 px-4 py-3">
      <p className="text-sm font-medium">
        {app.company} · {app.name} <span className="text-ink-subtle">({app.environment.toLowerCase()})</span>
      </p>
      <div className="flex flex-wrap items-end gap-3">
        <TextField label="Confirm within (hours, up to 2160)" value={hours} onChange={setHours} />
        <TextField label="Contract reference" value={contract} onChange={setContract} />
        <Button size="sm" variant="secondary" pending={save.isPending} isDisabled={!valid} onPress={() => save.mutate(undefined)}>
          Save
        </Button>
      </div>
      {save.error ? <ApiErrorView error={save.error} title="Not saved" /> : null}
    </li>
  );
}

/** Corrected results that still need a person (CR-211): the operator reads each one, does what is needed outside this screen, and records it. */
export function VerifyCorrectionsView() {
  const [sandbox, setSandbox] = useState(false);
  const [closing, setClosing] = useState<CorrectionItem | null>(null);
  const list = useCellQuery([...KEY, String(sandbox)], (api) => api.commercial.verifyCorrections(sandbox));
  if (list.error) return <ApiErrorView error={list.error} title="The list could not be loaded" />;
  if (!list.data) return <p className="text-sm text-ink-muted">Loading…</p>;
  const { items, applications, companies } = list.data;
  return (
    <div className="space-y-5">
      <Banner tone="info">
        Nothing is suspended automatically. Where an approval no longer stands, ask the company to review the access it gave, then record what was done.
      </Banner>
      <Button size="sm" variant="secondary" onPress={() => setSandbox(!sandbox)}>
        {sandbox ? "Hide test checks" : "Include test checks"}
      </Button>
      {items.length === 0 ? (
        <EmptyState icon={ClipboardCheck} title="Nothing to deal with">
          No corrected result or missed confirmation is waiting.
        </EmptyState>
      ) : (
        <Card>
          <ul className="divide-y divide-border">
            {items.map((item) => (
              <li key={`${item.tenant_id}:${item.kind}:${item.reference}:${item.revision}`} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                <span className="min-w-0 space-y-1">
                  <span className="flex flex-wrap items-center gap-2 text-sm font-medium">
                    {item.company}
                    {item.application ? <span className="text-ink-subtle">{item.application}</span> : null}
                    {item.approval_withdrawn ? <Badge tone="danger" size="sm">Approval withdrawn: review access</Badge> : null}
                    {item.overdue ? <Badge tone="warn" size="sm">Confirmation overdue</Badge> : null}
                    {item.customer_confirmed ? <Badge tone="info" size="sm">Company says applied</Badge> : null}
                  </span>
                  <span className="block truncate font-mono text-xs text-ink-subtle">{item.reference}</span>
                  <span className="block text-sm text-ink-muted">
                    {item.what ?? (item.previous_outcome ? `${words(item.previous_outcome)} → ${words(item.outcome)}` : words(item.outcome))} · <DateTime value={item.changed_at} />
                  </span>
                </span>
                <Button size="sm" variant="secondary" onPress={() => setClosing(item)}>
                  Record what was done
                </Button>
              </li>
            ))}
          </ul>
        </Card>
      )}
      <AddForm companies={companies} />
      {applications.length ? (
        <Card>
          <div className="px-4 pt-4">
            <h3 className="text-sm font-semibold">Confirmation deadlines</h3>
            <p className="text-sm text-ink-muted">Set one only where the company agreed to it. It applies to results decided from now on.</p>
          </div>
          <ul className="divide-y divide-border">
            {applications.map((app) => (
              <Deadline key={app.application_id} app={app} />
            ))}
          </ul>
        </Card>
      ) : null}
      {closing ? <CloseDialog item={closing} onClose={() => setClosing(null)} /> : null}
    </div>
  );
}
