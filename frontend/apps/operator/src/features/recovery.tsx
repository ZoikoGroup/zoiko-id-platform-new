"use client";

import type { RecoveryKind, RecoveryOperation } from "@zoiko/api-client";
import {
  Banner,
  Button,
  Card,
  Checkbox,
  Code,
  CopyId,
  DataTable,
  DateTime,
  Dialog,
  EmptyState,
  KeyValues,
  PageHeader,
  RadioCards,
  StatusBadge,
  TextField,
  type Column,
} from "@zoiko/ui";
import { CheckCircle2, Circle, CircleDot, CircleX, LifeBuoy, Plus } from "lucide-react";
import { useState } from "react";

import { ApiErrorView, QueryView, useCellMutation, useCellQuery } from "@/lib/op";

import { CapabilityHint, KIND_CAPABILITY, PROBES, seconds } from "./recovery-shared";

const OPS_KEY = ["platform", "operations"];

const KINDS: { id: RecoveryKind; label: string; description: string }[] = [
  { id: "FAILOVER", label: "Server is down", description: "Switch the company to its backup server." },
  { id: "MIGRATION", label: "Move a company", description: "Move the company to another server on purpose." },
  { id: "FAILBACK", label: "Move it back", description: "The old server is fixed. Return the company to it." },
  { id: "RESTORE", label: "Data was lost", description: "Follow the checklist for restoring from a backup." },
];

type Company = { tenant_id: string; workspace: string; name: string; home_cell_id: string | null; recovery_cells: string[] };

/** The servers this choice can actually use: a failover goes only to the company's backup servers, a move never to the server it is already on. */
function usable<T extends { cell_id: string }>(kind: RecoveryKind, company: Company | null, servers: T[]): T[] {
  if (kind === "RESTORE" || !company) return servers;
  if (kind === "FAILOVER") return servers.filter((s) => company.recovery_cells.includes(s.cell_id) && s.cell_id !== company.home_cell_id);
  return servers.filter((s) => s.cell_id !== company.home_cell_id);
}

export function Declare({ onClose, onDeclared }: { onClose: () => void; onDeclared: (op: RecoveryOperation) => void }) {
  const [kind, setKind] = useState<RecoveryKind>("FAILOVER");
  const [search, setSearch] = useState("");
  const [company, setCompany] = useState<Company | null>(null);
  const [server, setServer] = useState("");
  const q = company ? "" : search.trim();
  const options = useCellQuery(["platform", "recovery-options", q], (api) => api.platform.recoveryOptions(q));
  const servers = usable(kind, company, options.data?.servers ?? []);
  const chosen = servers.some((s) => s.cell_id === server) ? server : "";
  const declare = useCellMutation(
    (api) => (kind === "RESTORE" ? api.platform.restore(chosen, company?.tenant_id ?? null) : api.platform.declare(kind, company?.tenant_id ?? "", chosen)),
    { invalidate: [OPS_KEY], success: "Started", onSuccess: (op) => onDeclared(op) },
  );
  const optional = kind === "RESTORE";
  const valid = (optional || company !== null) && chosen !== "";
  const homeServer = options.data?.servers.find((s) => s.cell_id === company?.home_cell_id);
  const home = homeServer?.name ?? company?.home_cell_id;
  return (
    <Dialog
      isOpen
      onOpenChange={(o) => !o && !declare.isPending && onClose()}
      title="What happened?"
      description="Starting only opens a checklist. Nothing moves until you go through its steps."
      size="lg"
      footer={
        <>
          <Button variant="secondary" onPress={onClose}>
            Cancel
          </Button>
          <Button variant={kind === "FAILOVER" ? "danger" : "primary"} pending={declare.isPending} isDisabled={!valid} onPress={() => declare.mutate(undefined)}>
            Start
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        <RadioCards label="I need to" value={kind} onChange={(v) => setKind(v as RecoveryKind)} columns={2} options={KINDS} />
        {company ? (
          <div>
            <div className="text-sm font-medium text-ink">Company</div>
            <div className="mt-1 flex items-center justify-between gap-3 rounded-card border border-border p-3">
              <div>
                <div className="text-sm text-ink">{company.name}</div>
                <div className="text-xs text-ink-muted">{home ? `Now on ${home}` : company.workspace}</div>
              </div>
              <Button size="sm" variant="ghost" onPress={() => setCompany(null)}>
                Change
              </Button>
            </div>
          </div>
        ) : (
          <div className="space-y-2">
            <TextField label={optional ? "Company (leave empty for the whole server)" : "Company"} isRequired={!optional} value={search} onChange={setSearch} placeholder="Type the company name" />
            {q.length >= 2 && options.data ? (
              options.data.companies.length ? (
                <ul className="divide-y divide-border rounded-card border border-border">
                  {options.data.companies.map((c) => (
                    <li key={c.tenant_id}>
                      <button type="button" className="w-full p-3 text-left hover:bg-surface-muted" onClick={() => setCompany(c)}>
                        <span className="block text-sm text-ink">{c.name}</span>
                        <span className="block text-xs text-ink-muted">{c.workspace}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p role="status" className="text-sm text-ink-muted">
                  No company has that name.
                </p>
              )
            ) : null}
          </div>
        )}
        {!optional && !company ? null : options.data ? (
          servers.length === 0 ? (
            <Banner tone="info" title={kind === "FAILOVER" ? `${company?.name} has no backup server` : "There is no other server"}>
              {kind === "FAILOVER"
                ? homeServer?.recovery_ready === false
                  ? homeServer.recovery_gaps?.some((g) => g.startsWith("RECOVERY_CELL_NOT_PROVISIONED"))
                    ? `There is nowhere to switch this company to: the backup server for ${home ?? "its server"} is approved but has not been set up yet. It can be used once the infrastructure team has built it.`
                    : `There is nowhere to switch this company to: ${home ?? "its server"} has no approved backup server yet. Setting one up, and Legal approval where it is in another country, is an infrastructure and compliance task.`
                  : "There is nowhere to switch this company to. A backup server has to be set up for it first."
                : "There is nowhere to move this company to."}
            </Banner>
          ) : (
          <RadioCards
            label={kind === "RESTORE" ? "Which server" : "To which server"}
            value={chosen}
            onChange={setServer}
            columns={2}
            options={servers.map((s) => ({ id: s.cell_id, label: s.name, description: s.cell_id }))}
          />
          )
        ) : options.error ? (
          <ApiErrorView error={options.error} title="The server list could not be loaded" />
        ) : null}
        {declare.error ? (
          <>
            <ApiErrorView error={declare.error} title="Not started" />
            <CapabilityHint error={declare.error} capability={KIND_CAPABILITY[kind] ?? ""} />
          </>
        ) : null}
      </div>
    </Dialog>
  );
}

function StepRunner({ op }: { op: RecoveryOperation }) {
  const step = op.next_step;
  const [evidence, setEvidence] = useState("");
  const [probes, setProbes] = useState<Record<string, boolean>>({});
  const [reason, setReason] = useState("");
  const [aborting, setAborting] = useState(false);
  const key = [...OPS_KEY, op.operation_id];
  const advance = useCellMutation(
    (api) =>
      api.platform.advance(op.operation_id, {
        step: step?.name ?? "",
        evidence_ref: evidence.trim() || null,
        probes: step && PROBES[step.name] ? probes : null,
      }),
    {
      invalidate: [OPS_KEY, key],
      success: (r) => (r.status === "COMPLETED" ? "Operation completed" : `${step?.name ?? "Step"} done`),
      onSuccess: () => {
        setEvidence("");
        setProbes({});
      },
    },
  );
  const abort = useCellMutation((api) => api.platform.abort(op.operation_id, reason.trim()), { invalidate: [OPS_KEY, key], success: "Operation aborted" });
  if (!step || (op.status !== "OPEN" && op.status !== "BLOCKED")) return null;
  const probeList = PROBES[step.name];
  const confirm = step.type === "CONFIRM";
  const ready = !confirm || (evidence.trim().length > 0 && (!probeList || probeList.every((p) => probes[p.id])));
  return (
    <Card title={`Next: ${step.name}`} description={step.detail}>
      <div className="space-y-4">
        {op.status === "BLOCKED" ? (
          <Banner tone="warn" title={`Blocked: ${op.blocked_code ?? ""}`}>
            Fix the cause (readiness, residency, probes), then retry this step, or abort before cutover.
          </Banner>
        ) : null}
        {confirm ? (
          <>
            <p className="text-sm text-ink-muted">
              An infrastructure action done outside the platform. Do it, then record the reference that proves it (change ID, ticket, log link).
            </p>
            <TextField label="Evidence reference" isRequired mono value={evidence} onChange={setEvidence} placeholder="CHG-1234" />
            {probeList ? (
              <fieldset className="space-y-2">
                <legend className="text-sm font-medium text-ink">Every probe must pass</legend>
                <div className="grid gap-2 sm:grid-cols-2">
                  {probeList.map((p) => (
                    <Checkbox key={p.id} isSelected={!!probes[p.id]} onChange={(v) => setProbes((s) => ({ ...s, [p.id]: v }))}>
                      {p.label}
                    </Checkbox>
                  ))}
                </div>
              </fieldset>
            ) : null}
          </>
        ) : (
          <p className="text-sm text-ink-muted">The platform runs this step itself and records the gate report.</p>
        )}
        <div className="flex flex-wrap gap-2">
          <Button pending={advance.isPending} isDisabled={!ready} onPress={() => advance.mutate(undefined)}>
            {confirm ? "Confirm step" : "Run step"}
          </Button>
          {op.epoch_after === null ? (
            <Button variant="ghost" onPress={() => setAborting((a) => !a)}>
              Abort…
            </Button>
          ) : null}
        </div>
        {advance.error ? (
          <>
            <ApiErrorView error={advance.error} title="Step not completed" />
            <CapabilityHint error={advance.error} capability={KIND_CAPABILITY[op.kind] ?? ""} />
          </>
        ) : null}
        {aborting ? (
          <div className="space-y-2 rounded-card border border-border p-3">
            <TextField label="Why abort" value={reason} onChange={setReason} />
            <Button size="sm" variant="danger" pending={abort.isPending} isDisabled={reason.trim().length < 4} onPress={() => abort.mutate(undefined)}>
              Abort operation
            </Button>
            {abort.error ? <ApiErrorView error={abort.error} /> : null}
          </div>
        ) : null}
        {op.epoch_after !== null ? (
          <p className="text-xs text-ink-muted">The epochs have advanced: the new writer is authoritative. The only way back is a governed failback.</p>
        ) : null}
      </div>
    </Card>
  );
}

function OperationDetail({ id }: { id: string }) {
  const op = useCellQuery([...OPS_KEY, id], (api) => api.platform.operation(id), { refetchInterval: 10_000 });
  return (
    <QueryView query={op}>
      {(o) => (
        <div className="space-y-4">
          <KeyValues
            columns={3}
            items={[
              ["Kind", o.kind.toLowerCase()],
              ["Status", <StatusBadge key="s" state={o.status} kind="Operation" size="xs" />],
              ["Tenant", o.tenant_id ? <CopyId key="t" value={o.tenant_id} label="tenant" /> : "—"],
              ["From", <span key="f" className="font-mono">{o.source_cell_id}</span>],
              ["To", <span key="d" className="font-mono">{o.target_cell_id}</span>],
              ["Epoch", o.epoch_after !== null ? `${o.epoch_before ?? "—"} → ${o.epoch_after}` : (o.epoch_before ?? "—")],
              ["Declared", <DateTime key="a" value={o.declared_at} />],
              ["Completed", o.completed_at ? <DateTime key="c" value={o.completed_at} /> : "—"],
              ["Observed RTO", seconds(o.observed_rto_s)],
            ]}
          />
          <ol className="space-y-2" aria-label="Runbook">
            {o.runbook.map((s, i) => {
              const current = i === o.steps_done && (o.status === "OPEN" || o.status === "BLOCKED");
              const blocked = current && o.status === "BLOCKED";
              const Icon = s.done ? CheckCircle2 : blocked ? CircleX : current ? CircleDot : Circle;
              return (
                <li key={s.name} className="flex items-start gap-3">
                  <Icon aria-hidden className={`mt-0.5 size-4 ${s.done ? "text-ok-fg" : blocked ? "text-danger-fg" : current ? "text-brand-700" : "text-ink-subtle"}`} />
                  <div>
                    <div className="text-sm font-medium text-ink">
                      {i + 1}. {s.name} <span className="text-xs font-normal text-ink-muted">{s.type === "AUTO" ? "platform" : "operator"}</span>
                    </div>
                    <div className="text-xs text-ink-muted">{s.detail}</div>
                  </div>
                </li>
              );
            })}
          </ol>
          <StepRunner op={o} />
          {o.steps?.length ? (
            <Card title="Step log" description="Append-only: who did what, with the evidence reference and gate report.">
              <ul className="divide-y divide-border">
                {o.steps.map((s) => (
                  <li key={s.seq} className="space-y-1 py-2 text-sm">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-ink">{s.step}</span>
                      <StatusBadge state={s.outcome} kind="Step" size="xs" />
                      <DateTime value={s.at} />
                      {s.evidence_ref ? <Code>{s.evidence_ref}</Code> : null}
                    </div>
                    {s.report.length ? (
                      <ul className="space-y-0.5 text-xs text-ink-muted">
                        {s.report.map((g) => (
                          <li key={g.gate_id}>
                            {g.status === "PASS" ? "✓" : "✗"} <span className="font-mono">{g.gate_id}</span>
                            {g.detail ? ` — ${g.detail}` : ""}
                            {g.code ? <> (<Code>{g.code}</Code>)</> : null}
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}
        </div>
      )}
    </QueryView>
  );
}

/** Governed recovery operations (RESILIENCE-001 sections 15-20; TENANCY-001 section 15). */
export function RecoveryPage() {
  const ops = useCellQuery(OPS_KEY, (api) => api.platform.operations(), { refetchInterval: 15_000 });
  const [declaring, setDeclaring] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const columns: Column<RecoveryOperation>[] = [
    { key: "kind", header: "Operation", pinned: true, render: (o) => <span className="font-medium text-ink">{o.kind.toLowerCase()}</span> },
    { key: "tenant", header: "Tenant", render: (o) => (o.tenant_id ? <span className="font-mono text-2xs">{o.tenant_id}</span> : "—") },
    { key: "route", header: "Cells", render: (o) => <span className="font-mono text-xs">{o.source_cell_id} → {o.target_cell_id}</span> },
    { key: "status", header: "Status", render: (o) => <StatusBadge state={o.status} kind="Operation" size="xs" /> },
    { key: "step", header: "Progress", render: (o) => `${o.steps_done}/${o.runbook.length}${o.next_step ? ` · next ${o.next_step.name}` : ""}` },
    { key: "at", header: "Declared", render: (o) => <DateTime value={o.declared_at} />, sortValue: (o) => o.declared_at },
    {
      key: "a",
      header: "",
      align: "end",
      render: (o) => (
        <Button size="xs" variant="secondary" onPress={() => setOpen(o.operation_id)}>
          Open
        </Button>
      ),
    },
  ];
  return (
    <>
      <PageHeader
        icon={LifeBuoy}
        title="Recovery operations"
        description="Move a company to another server, or follow the checklist when a server is down or data is lost."
        actions={
          <Button icon={<Plus aria-hidden className="size-4" />} onPress={() => setDeclaring(true)}>
            Start recovery
          </Button>
        }
      />
      <Card padded={false}>
        <QueryView query={ops}>
          {(r) =>
            r.operations.length ? (
              <DataTable caption="Recovery operations" columns={columns} rows={r.operations} rowKey={(o) => o.operation_id} />
            ) : (
              <EmptyState title="Nothing to recover" icon={LifeBuoy}>
                When you start a move or a recovery, its checklist appears here.
              </EmptyState>
            )
          }
        </QueryView>
      </Card>
      {declaring ? (
        <Declare
          onClose={() => setDeclaring(false)}
          onDeclared={(op) => {
            setDeclaring(false);
            setOpen(op.operation_id);
          }}
        />
      ) : null}
      {open ? (
        <Dialog isOpen onOpenChange={(o) => !o && setOpen(null)} title="Recovery operation" size="lg" footer={<Button onPress={() => setOpen(null)}>Close</Button>}>
          <OperationDetail id={open} />
        </Dialog>
      ) : null}
    </>
  );
}
