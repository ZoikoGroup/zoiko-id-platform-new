"use client";

import type { Payables as AP } from "@zoiko/api-client";
import { Badge, Banner, Button, Card, CopyId, DataTable, DateTime, Dialog, EmptyState, KeyValues, SidePanel, TextField, type Column } from "@zoiko/ui";
import { Building2, Landmark, Plus } from "lucide-react";
import { useState } from "react";

import { ApiErrorView, QueryView, useCellMutation, useCellQuery } from "@/lib/cell";

import { BILL_STATUS, EMPTY_BANK, VERIFY_CHOICES, bankBody, bankKind, bankProblems, bankTouched, money, verifyReference, type BankForm } from "./payables-logic";
import { ALL, KEYS, Pill, ReasonDialog, useMe } from "./shared";

function onHold(s: AP.Supplier): boolean {
  return Boolean(s.bank_hold_until && new Date(s.bank_hold_until) > new Date());
}

const columns: Column<AP.Supplier>[] = [
  { key: "name", header: "Supplier", pinned: true, render: (s) => s.name, sortValue: (s) => s.name },
  { key: "country", header: "Country", render: (s) => s.country ?? "—" },
  {
    key: "state",
    header: "Standing",
    render: (s) =>
      s.status === "BLOCKED" ? (
        <Badge tone="danger" size="xs">Blocked</Badge>
      ) : s.verified ? (
        <Badge tone="ok" size="xs">Verified</Badge>
      ) : (
        <Badge tone="warn" size="xs">Not verified</Badge>
      ),
  },
  {
    key: "bank",
    header: "Bank account",
    render: (s) =>
      s.bank_masked ? (
        <span className="inline-flex items-center gap-2">
          <span className="font-mono text-xs">{s.bank_masked}</span>
          {onHold(s) ? <Badge tone="warn" size="xs">New, on hold</Badge> : null}
        </span>
      ) : (
        <span className="text-ink-muted">None yet</span>
      ),
  },
];

export function SuppliersSection() {
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const suppliers = useCellQuery(KEYS.suppliers, (a) => a.payables.suppliers());
  const changes = useCellQuery(KEYS.bankChanges, (a) => a.payables.bankChanges(true));
  const me = useMe();
  const waiting = (changes.data?.bank_changes ?? []).filter((c) => c.requested_by !== me);
  return (
    <div className="space-y-4">
      {waiting.length > 0 ? (
        <Banner tone="warn" title={`${waiting.length} bank detail change${waiting.length === 1 ? "" : "s"} waiting for you`}>
          Someone asked to change a supplier&apos;s bank account. Call the supplier on a number you already had (not one from the email or the bill) before you confirm.
          Open the supplier to decide.
        </Banner>
      ) : null}
      <Card
        padded={false}
        title="Suppliers"
        description="Who the company pays. Bank details are entered by one person and confirmed by a second, then only shown masked."
        actions={
          <Button size="sm" icon={<Plus aria-hidden className="size-4" />} onPress={() => setAdding(true)}>
            Add supplier
          </Button>
        }
      >
        <QueryView query={suppliers}>
          {(data) => (
            <DataTable
              caption="Suppliers"
              columns={columns}
              rows={data.suppliers}
              rowKey={(s) => s.supplier_id}
              onRowAction={(s) => setOpen(s.supplier_id)}
              selectedKey={open}
              empty={
                <EmptyState icon={Building2} title="No suppliers yet">
                  Add the companies you buy from, verify them, and add their bank details.
                </EmptyState>
              }
            />
          )}
        </QueryView>
      </Card>
      <AddSupplierDialog isOpen={adding} onClose={() => setAdding(false)} onAdded={setOpen} />
      {open ? <SupplierPanel supplierId={open} onClose={() => setOpen(null)} /> : null}
    </div>
  );
}

function BankFields({ f, set }: { f: BankForm; set: (k: keyof BankForm) => (v: string) => void }) {
  const kind = bankKind(f.country);
  return (
    <>
      <TextField label="Account holder" isRequired value={f.account_name} onChange={set("account_name")} />
      <TextField label="Bank's country" isRequired mono value={f.country} onChange={(v) => set("country")(v.toUpperCase())} placeholder="IN" />
      {kind.iban ? (
        <>
          <TextField label="IBAN" isRequired mono value={f.iban} onChange={set("iban")} placeholder="DE89 3704 0044 0532 0130 00" />
          <TextField label="BIC / SWIFT (optional)" mono value={f.bic} onChange={set("bic")} />
        </>
      ) : (
        <>
          <TextField label="Account number" isRequired mono value={f.account_number} onChange={set("account_number")} />
          <TextField label={kind.codeLabel ?? "Bank code"} isRequired mono value={f.bank_code} onChange={set("bank_code")} />
        </>
      )}
    </>
  );
}

/** One step: the supplier, and (optionally) its bank details, which still go to a second person to confirm. Only the legal name is required. */
function AddSupplierDialog({ isOpen, onClose, onAdded }: { isOpen: boolean; onClose: () => void; onAdded: (id: string) => void }) {
  const blank = { name: "", country: "", registration_number: "", tax_id: "", email: "" };
  const [f, setF] = useState(blank);
  const [bank, setBank] = useState<BankForm>(EMPTY_BANK);
  const [withBank, setWithBank] = useState(false);
  const [more, setMore] = useState(false);
  const [problems, setProblems] = useState<string[]>([]);
  const add = useCellMutation(
    async (a, v: { body: AP.SupplierIn; bank: AP.BankIn | null }) => {
      const supplier = await a.payables.addSupplier(v.body);
      if (!v.bank) return { supplier, bank: "none" as const };
      try {
        await a.payables.requestBankChange(supplier.supplier_id, { bank: v.bank, reason: "First bank details" });
        return { supplier, bank: "sent" as const };
      } catch {
        return { supplier, bank: "failed" as const };
      }
    },
    {
      invalidate: ALL,
      success: (r) =>
        r.bank === "sent"
          ? "Supplier added. The bank details are waiting for a second person to confirm"
          : r.bank === "failed"
            ? "Supplier added, but the bank details were not sent. Add them from the supplier's page"
            : "Supplier added",
      onSuccess: (r) => {
        setF(blank);
        setBank(EMPTY_BANK);
        setWithBank(false);
        setMore(false);
        onClose();
        onAdded(r.supplier.supplier_id);
      },
    },
  );
  const set = (k: keyof typeof f) => (v: string) => setF((x) => ({ ...x, [k]: v }));
  const setB = (k: keyof BankForm) => (v: string) => setBank((x) => ({ ...x, [k]: v }));
  function submit() {
    const found: string[] = [];
    if (!f.name.trim()) found.push("Type the supplier's legal name.");
    if (f.country && !/^[A-Za-z]{2}$/.test(f.country.trim())) found.push("The country is two letters, like IN or DE.");
    // the bank section is filled from the supplier's own name and country, so the person only types the account itself
    const full: BankForm = { ...bank, account_name: bank.account_name || f.name, country: bank.country || f.country };
    const sendBank = withBank && bankTouched(bank);
    if (sendBank) found.push(...bankProblems(full));
    setProblems(found);
    if (found.length > 0) return;
    const opt = (v: string) => v.trim() || null;
    add.mutate({
      body: { name: f.name.trim(), country: f.country.trim().toUpperCase() || null, registration_number: opt(f.registration_number), tax_id: opt(f.tax_id), email: opt(f.email) },
      bank: sendBank ? bankBody(full) : null,
    });
  }
  return (
    <Dialog
      isOpen={isOpen}
      onOpenChange={(o) => !o && !add.isPending && onClose()}
      title="Add a supplier"
      description="Only the legal name is needed. Everything else can be added later."
      footer={
        <>
          <Button variant="secondary" isDisabled={add.isPending} onPress={onClose}>
            Cancel
          </Button>
          <Button pending={add.isPending} onPress={submit}>
            Add supplier
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField label="Legal name" isRequired value={f.name} onChange={set("name")} className="sm:col-span-2" />
        <TextField label="Country" mono value={f.country} onChange={(v) => set("country")(v.toUpperCase())} placeholder="IN" />
        <TextField label="Accounts email" type="email" value={f.email} onChange={set("email")} />
        {more ? (
          <>
            <TextField label="Company registration number" mono value={f.registration_number} onChange={set("registration_number")} />
            <TextField label="Tax number (VAT, GSTIN)" mono value={f.tax_id} onChange={set("tax_id")} />
          </>
        ) : (
          <div className="sm:col-span-2">
            <Button variant="secondary" size="sm" onPress={() => setMore(true)}>
              Add registration and tax numbers
            </Button>
          </div>
        )}
        {withBank ? (
          <>
            <p className="text-sm text-ink-muted sm:col-span-2">
              Bank details take effect only when a second person confirms them. Never copy them from an email or a bill without calling the supplier.
            </p>
            <BankFields f={{ ...bank, account_name: bank.account_name || f.name, country: bank.country || f.country }} set={setB} />
          </>
        ) : (
          <div className="sm:col-span-2">
            <Button variant="secondary" size="sm" icon={<Landmark aria-hidden className="size-4" />} onPress={() => setWithBank(true)}>
              Add bank details now (optional)
            </Button>
          </div>
        )}
        {problems.length > 0 ? (
          <div className="sm:col-span-2">
            <Banner tone="danger" title="Check the supplier">
              <ul className="list-disc pl-5">
                {problems.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
            </Banner>
          </div>
        ) : null}
        {add.error ? <ApiErrorView error={add.error} /> : null}
      </div>
    </Dialog>
  );
}

function SupplierPanel({ supplierId, onClose }: { supplierId: string; onClose: () => void }) {
  const me = useMe();
  const q = useCellQuery(KEYS.supplier(supplierId), (a) => a.payables.supplier(supplierId));
  const [ask, setAsk] = useState<null | "block" | "reject-bank">(null);
  const [verifying, setVerifying] = useState(false);
  const [bank, setBank] = useState(false);
  const act = useCellMutation(
    (a, v: { action: "block" | "unblock" | "verify" | "unverify"; reason?: string; verification_ref?: string; version: number }) =>
      a.payables.supplierAction(supplierId, v.action, { reason: v.reason, verification_ref: v.verification_ref, expected_version: v.version }),
    {
      invalidate: ALL,
      success: "Saved",
      onSuccess: () => {
        setAsk(null);
        setVerifying(false);
      },
    },
  );
  const decide = useCellMutation(
    (a, v: { id: string; decision: "confirm" | "reject" | "cancel"; reason?: string }) => a.payables.decideBankChange(v.id, v.decision, v.reason),
    {
      invalidate: ALL,
      success: (r) => (r.status === "CONFIRMED" ? "Bank details confirmed" : r.status === "REJECTED" ? "Bank change rejected" : "Bank change cancelled"),
      onSuccess: () => setAsk(null),
    },
  );
  return (
    <SidePanel isOpen onOpenChange={(o) => !o && onClose()} title="Supplier" subtitle={q.data?.name}>
      <QueryView query={q}>
        {(s) => {
          const pending = s.bank_changes.find((c) => c.status === "REQUESTED");
          return (
            <div className="space-y-5">
              <KeyValues
                items={[
                  ["Country", s.country ?? "—"],
                  ["Registration number", s.registration_number ?? "—"],
                  ["Tax number", s.tax_id ?? "—"],
                  ["Accounts email", s.email ?? "—"],
                  ["Standing", s.status === "BLOCKED" ? `Blocked: ${s.block_reason}` : s.verified ? `Verified (${s.verification_ref})` : "Not verified"],
                  ["Bank account", s.bank_masked ? <span key="b" className="font-mono">{s.bank_masked}</span> : "None yet"],
                ]}
              />
              {onHold(s) ? (
                <Banner tone="warn" title="New bank details are on hold">
                  Bills to this supplier are not paid until <DateTime value={s.bank_hold_until} />. This gives time to catch a fraudulent change.
                </Banner>
              ) : null}
              {s.bank_shared_with > 0 ? (
                <Banner tone="danger" title="Another supplier has the same bank account">
                  {s.bank_shared_with} other supplier{s.bank_shared_with === 1 ? "" : "s"} in your list pay into this account. Check it is not a fraud before approving bills.
                </Banner>
              ) : null}
              <div className="flex flex-wrap gap-2">
                {s.verified ? (
                  <Button variant="secondary" pending={act.isPending} onPress={() => act.mutate({ action: "unverify", version: s.version })}>
                    Mark not verified
                  </Button>
                ) : (
                  <Button onPress={() => setVerifying(true)}>Verify</Button>
                )}
                {s.status === "BLOCKED" ? (
                  <Button variant="secondary" pending={act.isPending} onPress={() => act.mutate({ action: "unblock", version: s.version })}>
                    Unblock
                  </Button>
                ) : (
                  <Button variant="danger-outline" onPress={() => setAsk("block")}>
                    Block
                  </Button>
                )}
                {!pending ? (
                  <Button variant="secondary" icon={<Landmark aria-hidden className="size-4" />} onPress={() => setBank(true)}>
                    {s.has_bank ? "Change bank details" : "Add bank details"}
                  </Button>
                ) : null}
              </div>
              {act.error && !ask && !verifying ? <ApiErrorView error={act.error} /> : null}
              {pending ? (
                <Card title="Bank change waiting" description={`New account ${pending.new_masked} (${pending.new_country}). Reason: ${pending.reason}`}>
                  {pending.requested_by === me ? (
                    <div className="space-y-2">
                      <p className="text-sm">You asked for this change, so a second person confirms it.</p>
                      <Button variant="secondary" pending={decide.isPending} onPress={() => decide.mutate({ id: pending.change_id, decision: "cancel" })}>
                        Cancel my request
                      </Button>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <p className="text-sm">
                        Before you confirm, call the supplier on a number you already had, not one from the request, and check the account with them.
                      </p>
                      <div className="flex gap-2">
                        <Button pending={decide.isPending} onPress={() => decide.mutate({ id: pending.change_id, decision: "confirm" })}>
                          Confirm the new account
                        </Button>
                        <Button variant="secondary" onPress={() => setAsk("reject-bank")}>
                          Reject
                        </Button>
                      </div>
                    </div>
                  )}
                  {decide.error && !ask ? <ApiErrorView error={decide.error} /> : null}
                </Card>
              ) : null}
              <section className="space-y-2">
                <h3 className="text-sm font-semibold">Bills</h3>
                {s.bills.length === 0 ? (
                  <p className="text-sm text-ink-muted">No bills yet.</p>
                ) : (
                  <ul className="space-y-1 text-sm">
                    {s.bills.slice(0, 20).map((b) => (
                      <li key={b.bill_id} className="flex items-center justify-between gap-2">
                        <span className="font-mono text-xs">{b.reference}</span>
                        <span>{money(b.amount, b.currency)}</span>
                        <Pill map={BILL_STATUS} value={b.status} />
                      </li>
                    ))}
                  </ul>
                )}
              </section>
              <section className="space-y-1">
                <h3 className="text-sm font-semibold">Bank detail changes</h3>
                {s.bank_changes.length === 0 ? (
                  <p className="text-sm text-ink-muted">None.</p>
                ) : (
                  <ul className="space-y-2 text-sm">
                    {s.bank_changes.map((c) => (
                      <li key={c.change_id}>
                        <span className="font-mono text-xs">{c.new_masked}</span> · {c.status.toLowerCase()} · <DateTime value={c.decided_at ?? c.requested_at} /> ·{" "}
                        <CopyId value={c.requested_by} label="asked by" />
                      </li>
                    ))}
                  </ul>
                )}
              </section>
              <VerifyDialog
                isOpen={verifying}
                pending={act.isPending}
                error={act.error}
                suggestion={s.registration_number ?? undefined}
                onClose={() => {
                  act.reset();
                  setVerifying(false);
                }}
                onSubmit={(ref) => act.mutate({ action: "verify", verification_ref: ref, version: s.version })}
              />
              <BankDialog isOpen={bank} supplier={s} onClose={() => setBank(false)} />
              {ask ? (
                <ReasonDialog
                  isOpen
                  title={ask === "block" ? "Block the supplier" : "Reject the bank change"}
                  description={ask === "block" ? "Nobody approves or pays this supplier's bills while it is blocked." : "The current bank details stay as they are."}
                  action={ask === "block" ? "Block" : "Reject"}
                  pending={act.isPending || decide.isPending}
                  error={ask === "block" ? act.error : decide.error}
                  onClose={() => {
                    act.reset();
                    decide.reset();
                    setAsk(null);
                  }}
                  onSubmit={(reason) =>
                    ask === "block"
                      ? act.mutate({ action: "block", reason, version: s.version })
                      : pending && decide.mutate({ id: pending.change_id, decision: "reject", reason })
                  }
                />
              ) : null}
            </div>
          );
        }}
      </QueryView>
    </SidePanel>
  );
}

function VerifyDialog({ isOpen, pending, error, suggestion, onClose, onSubmit }: { isOpen: boolean; pending: boolean; error: unknown; suggestion?: string; onClose: () => void; onSubmit: (ref: string) => void }) {
  const [choice, setChoice] = useState<string | null>(null);
  const [detail, setDetail] = useState(suggestion ?? "");
  return (
    <Dialog
      isOpen={isOpen}
      onOpenChange={(o) => !o && !pending && onClose()}
      title="Verify the supplier"
      description="Tap what you checked. It is kept with the supplier."
      size="sm"
      footer={
        <>
          <Button variant="secondary" isDisabled={pending} onPress={onClose}>
            Cancel
          </Button>
          <Button pending={pending} isDisabled={!choice} onPress={() => choice && onSubmit(verifyReference(choice, detail))}>
            Verify
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <div className="flex flex-wrap gap-2" role="group" aria-label="What was checked">
          {VERIFY_CHOICES.map((c) => (
            <Button key={c} size="sm" variant={choice === c ? "primary" : "secondary"} aria-pressed={choice === c} onPress={() => setChoice(c)}>
              {c}
            </Button>
          ))}
        </div>
        <TextField label="Details (optional)" value={detail} onChange={setDetail} placeholder="A number or a note, for example the company registration number" />
        {error ? <ApiErrorView error={error} /> : null}
      </div>
    </Dialog>
  );
}

function BankDialog({ isOpen, supplier, onClose }: { isOpen: boolean; supplier: AP.SupplierDetail; onClose: () => void }) {
  const [f, setF] = useState<BankForm>({ ...EMPTY_BANK, account_name: supplier.name, country: supplier.country ?? "" });
  const [reason, setReason] = useState(supplier.has_bank ? "" : "First bank details");
  const [problems, setProblems] = useState<string[]>([]);
  const ask = useCellMutation((a, body: { bank: AP.BankIn; reason: string }) => a.payables.requestBankChange(supplier.supplier_id, body), {
    invalidate: ALL,
    success: "Sent to a second person to confirm",
    onSuccess: () => {
      setF({ ...EMPTY_BANK, account_name: supplier.name, country: supplier.country ?? "" });
      onClose();
    },
  });
  const set = (k: keyof BankForm) => (v: string) => setF((x) => ({ ...x, [k]: v }));
  function submit() {
    const found = bankProblems(f);
    if (!reason.trim()) found.push("Write why the account changes (who asked, and how it was checked).");
    setProblems(found);
    if (found.length === 0) ask.mutate({ bank: bankBody(f), reason: reason.trim() });
  }
  return (
    <Dialog
      isOpen={isOpen}
      onOpenChange={(o) => !o && !ask.isPending && onClose()}
      title={supplier.has_bank ? "Change bank details" : "Add bank details"}
      description="They take effect only when a second person confirms them. Never copy bank details from an email or a bill without calling the supplier."
      footer={
        <>
          <Button variant="secondary" isDisabled={ask.isPending} onPress={onClose}>
            Cancel
          </Button>
          <Button pending={ask.isPending} onPress={submit}>
            Send for confirmation
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <BankFields f={f} set={set} />
        <TextField label="Why" isRequired multiline rows={2} value={reason} onChange={setReason} className="sm:col-span-2" />
        {problems.length > 0 ? (
          <Banner tone="danger" title="Check the bank details">
            <ul className="list-disc pl-5">
              {problems.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          </Banner>
        ) : null}
        {ask.error ? <ApiErrorView error={ask.error} /> : null}
      </div>
    </Dialog>
  );
}
