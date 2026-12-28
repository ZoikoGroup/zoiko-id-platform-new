"use client";

import type { Payables as AP } from "@zoiko/api-client";
import { Badge, Banner, Button, Card, CopyId, DataTable, DateTime, Dialog, EmptyState, KeyValues, Select, SidePanel, TextField, useToast, type Column } from "@zoiko/ui";
import { Bot, FileText, Plus, Upload } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";

import { pdfFirstPageToJpeg } from "@/features/account/idv/pdf-page";
import { ApiErrorView, QueryView, useCellMutation, useCellQuery } from "@/lib/cell";
import { useRuntime } from "@/lib/runtime";

import {
  BILL_STATUS,
  EMPTY_BILL,
  addedMessage,
  agentRunSummary,
  approvalsLeft,
  approveBlocker,
  billBody,
  billProblems,
  fillFromUpload,
  money,
  needsDecision,
  saveBlob,
  toBase64,
  uploadProblem,
  type BillForm,
} from "./payables-logic";
import { AuditCheck } from "./audit-check";
import { ALL, CalendarDate, Checks, History, KEYS, Pill, ReasonDialog, useMe } from "./shared";

type View = "decide" | "all" | "approved" | "paid" | "closed";
const VIEWS: { id: View; label: string }[] = [
  { id: "decide", label: "Needs a decision" },
  { id: "approved", label: "Approved, not paid yet" },
  { id: "paid", label: "Paid" },
  { id: "closed", label: "Rejected or voided" },
  { id: "all", label: "All bills" },
];

function inView(b: AP.Bill, v: View): boolean {
  if (v === "decide") return needsDecision(b);
  if (v === "approved") return b.status === "APPROVED" || b.status === "SCHEDULED";
  if (v === "paid") return b.status === "PAID";
  if (v === "closed") return b.status === "REJECTED" || b.status === "VOIDED";
  return true;
}

const columns: Column<AP.Bill>[] = [
  { key: "supplier", header: "Supplier", pinned: true, render: (b) => b.supplier_name ?? b.vendor, sortValue: (b) => b.supplier_name ?? b.vendor },
  { key: "reference", header: "Bill number", render: (b) => <span className="font-mono text-xs">{b.reference}</span> },
  { key: "amount", header: "Amount", align: "end", render: (b) => money(b.amount, b.currency), sortValue: (b) => Number(b.amount) },
  { key: "due", header: "Due", render: (b) => (b.due_date ? <CalendarDate value={b.due_date} /> : "—"), sortValue: (b) => b.due_date ?? "" },
  { key: "status", header: "Status", render: (b) => <Pill map={BILL_STATUS} value={b.status} /> },
  {
    key: "checks",
    header: "Checks",
    render: (b) => {
      const block = b.checks.some((c) => c.severity === "BLOCK");
      const people = b.checks.filter((c) => c.severity !== "INFO").length;
      if (block) return <Badge tone="danger" size="xs">Blocked</Badge>;
      return people ? <Badge tone="warn" size="xs">{people} for people</Badge> : <Badge tone="ok" size="xs">Clear</Badge>;
    },
  },
  { key: "by", header: "Approved by", render: (b) => (b.approved_by_type === "AGENT" ? "Agent" : b.approved_by_type === "HUMAN" ? "People" : "—"), defaultHidden: true },
  { key: "po", header: "Purchase order", render: (b) => b.po_number ?? "—", defaultHidden: true },
];

export function BillsSection({ canAdd = true, canRunAgent = true }: { canAdd?: boolean; canRunAgent?: boolean } = {}) {
  const [view, setView] = useState<View>("decide");
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const bills = useCellQuery(KEYS.bills, (api) => api.payables.bills());
  const policy = useCellQuery(KEYS.policy, (api) => api.payables.policy());
  const [ran, setRan] = useState<AP.BillAgentResult | null>(null);
  const runAgent = useCellMutation((api) => api.payables.runBillAgent(), { invalidate: ALL, onSuccess: (r) => setRan(r) });
  const waiting = (bills.data?.bills ?? []).filter((b) => b.status === "PENDING").length;
  const hasAgent = Boolean(policy.data?.auto_run);
  return (
    <div className="space-y-4">
      {ran ? (
        <Banner tone={ran.not_run ? "warn" : "ok"} title="The bill agent finished">
          {agentRunSummary(ran)}
        </Banner>
      ) : null}
      {runAgent.error ? <ApiErrorView error={runAgent.error} /> : null}
      <Card
        padded={false}
        title="Bills"
        description="Every supplier bill, from the moment someone adds it to the day it is paid. An agent may approve small, clean bills; people decide the rest."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Select label="Show" hideLabel options={VIEWS} value={view} onChange={(v) => setView(v as View)} />
            {canRunAgent ? (
            <Button
              size="sm"
              variant="secondary"
              icon={<Bot aria-hidden className="size-4" />}
              pending={runAgent.isPending}
              isDisabled={!hasAgent || waiting === 0}
              onPress={() => {
                setRan(null);
                runAgent.mutate(undefined);
              }}
            >
              {hasAgent ? `Run bill agent${waiting ? ` (${waiting})` : ""}` : "No bill agent chosen"}
            </Button>
            ) : null}
            {canAdd ? (
              <Button size="sm" icon={<Plus aria-hidden className="size-4" />} onPress={() => setAdding(true)}>
                Add bill
              </Button>
            ) : null}
          </div>
        }
      >
        <QueryView query={bills}>
          {(data) => (
            <DataTable
              caption="Bills"
              columns={columns}
              rows={data.bills.filter((b) => inView(b, view))}
              rowKey={(b) => b.bill_id}
              onRowAction={(b) => setOpen(b.bill_id)}
              selectedKey={open}
              empty={
                <EmptyState icon={FileText} title={view === "decide" ? "Nothing waiting" : "No bills here"}>
                  {canAdd ? "Add a bill by typing it or uploading the supplier's PDF or photo." : "Bills you may approve will appear here."}
                </EmptyState>
              }
            />
          )}
        </QueryView>
      </Card>
      <AddBillDialog isOpen={adding} onClose={() => setAdding(false)} onAdded={(id) => setOpen(id)} />
      {open ? <BillPanel billId={open} onClose={() => setOpen(null)} /> : null}
    </div>
  );
}

function AddBillDialog({ isOpen, onClose, onAdded }: { isOpen: boolean; onClose: () => void; onAdded: (id: string) => void }) {
  const { api, protect } = useRuntime();
  const toast = useToast();
  const queryClient = useQueryClient();
  const suppliers = useCellQuery(KEYS.suppliers, (a) => a.payables.suppliers(), { enabled: isOpen });
  const orders = useCellQuery(KEYS.orders, (a) => a.payables.orders(), { enabled: isOpen });
  const policy = useCellQuery(KEYS.policy, (a) => a.payables.policy(), { enabled: isOpen });
  const [form, setForm] = useState<BillForm>(EMPTY_BILL);
  const [problems, setProblems] = useState<string[]>([]);
  const [reading, setReading] = useState(false);
  const [uploaded, setUploaded] = useState<AP.UploadedBill | null>(null);
  const [uploadError, setUploadError] = useState<unknown>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const add = useCellMutation((a, body: AP.BillIn) => a.payables.addBill(body), {
    invalidate: ALL,
    success: (b) => addedMessage(b),
    onSuccess: (b) => {
      close(true);
      onAdded(b.bill_id);
    },
  });
  const set = (k: keyof BillForm) => (v: string) => setForm((f) => ({ ...f, [k]: v }));

  function close(done = false) {
    if (add.isPending || reading) return;
    if (done || !add.isPending) {
      setForm(EMPTY_BILL);
      setUploaded(null);
    }
    setProblems([]);
    setUploadError(null);
    add.reset();
    onClose();
  }

  async function pick(file: File | undefined) {
    if (!file) return;
    const why = uploadProblem(file);
    if (why) return setUploadError(new Error(why));
    setUploadError(null);
    setReading(true);
    try {
      const isPdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name);
      // a PDF is read from a picture of its first page, drawn here; the PDF itself is kept as the bill's file
      const page = isPdf ? await pdfFirstPageToJpeg(file).catch(() => null) : null;
      const up = await protect(async () =>
        api.payables.upload({ file_name: file.name, content_base64: await toBase64(file), page_image_base64: page ? await toBase64(page) : null }),
      );
      if (up.bill) {
        // the company adds a clearly read upload at once (CR-191): nothing is left to fill in
        toast.notify({ tone: "ok", title: addedMessage(up.bill, "Bill added from the upload") });
        await Promise.all(ALL.map((queryKey) => queryClient.invalidateQueries({ queryKey })));
        close(true);
        onAdded(up.bill.bill_id);
        return;
      }
      setUploaded(up);
      setForm((f) => fillFromUpload(f, up, suppliers.data?.suppliers ?? [], policy.data?.currency ?? ""));
    } catch (e) {
      setUploadError(e);
    } finally {
      setReading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  function submit() {
    const found = billProblems(form);
    setProblems(found);
    if (found.length === 0) add.mutate(billBody(form));
  }

  const supplierOptions = [{ id: "", label: "Not in the supplier list yet" }, ...(suppliers.data?.suppliers ?? []).map((s) => ({ id: s.supplier_id, label: s.name }))];
  const orderOptions = [
    { id: "", label: "No purchase order" },
    ...(orders.data?.orders ?? [])
      .filter((o) => ["ORDERED", "PARTLY_RECEIVED", "RECEIVED"].includes(o.status))
      .map((o) => ({ id: o.request_id, label: `${o.po_number ?? "PO"} · ${o.vendor} · ${money(o.amount, o.currency)}` })),
  ];
  const read = uploaded?.read_fields ?? [];

  return (
    <Dialog
      isOpen={isOpen}
      onOpenChange={(o) => !o && close()}
      title="Add a bill"
      description="Upload the supplier's bill to fill this in, or type it. Check every field: what is read from a file is a draft."
      size="lg"
      footer={
        <>
          <Button variant="secondary" isDisabled={add.isPending || reading} onPress={() => close()}>
            Cancel
          </Button>
          <Button pending={add.isPending} isDisabled={reading} onPress={submit}>
            Add bill
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="rounded-lg border border-dashed border-line p-4">
          <input ref={fileRef} type="file" accept="application/pdf,image/png,image/jpeg" className="sr-only" aria-label="Bill file" onChange={(e) => void pick(e.target.files?.[0])} />
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="secondary" size="sm" pending={reading} icon={<Upload aria-hidden className="size-4" />} onPress={() => fileRef.current?.click()}>
              {uploaded ? "Upload a different file" : "Upload the bill (PDF, PNG or JPEG)"}
            </Button>
            {uploaded ? (
              <span className="text-sm text-ink-muted">
                {uploaded.file_name} · {read.length ? `read: ${read.join(", ").replaceAll("_", " ")}` : uploaded.ocr_available ? "nothing could be read: type it" : "reading is not switched on: type it"}
              </span>
            ) : (
              <span className="text-sm text-ink-muted">Scanned for viruses and kept sealed with the bill. Bank details on a bill are never read: they come from the supplier list.</span>
            )}
          </div>
          {uploaded?.duplicate ? (
            <Banner tone="warn" title="This exact file was uploaded before">
              Check that this bill was not already added.
            </Banner>
          ) : null}
          {uploadError ? <ApiErrorView error={uploadError} /> : null}
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Select
            label="Supplier"
            options={supplierOptions}
            value={form.supplier_id}
            onChange={(id) => setForm((f) => ({ ...f, supplier_id: id, vendor: suppliers.data?.suppliers.find((s) => s.supplier_id === id)?.name ?? f.vendor }))}
            description="A bill from a supplier in the list, verified and with confirmed bank details, can be approved by an agent and paid."
          />
          <TextField label="Supplier name on the bill" isRequired value={form.vendor} onChange={set("vendor")} />
          <TextField label="Bill number" isRequired mono value={form.reference} onChange={set("reference")} description="As the supplier wrote it." />
          <TextField label="What it is for" value={form.description} onChange={set("description")} />
          <TextField label="Bill date" type="date" value={form.issue_date} onChange={set("issue_date")} />
          <TextField label="Due date" type="date" value={form.due_date} onChange={set("due_date")} />
          <TextField label="Subtotal" mono value={form.subtotal} onChange={set("subtotal")} placeholder="1000.00" />
          <TextField label="Tax (VAT, GST)" mono value={form.tax_amount} onChange={set("tax_amount")} placeholder="180.00" />
          <TextField label="Total to pay" isRequired mono value={form.amount} onChange={set("amount")} placeholder="1180.00" />
          <TextField label="Currency" isRequired mono value={form.currency} onChange={(v) => set("currency")(v.toUpperCase())} placeholder={policy.data?.currency ?? "EUR"} />
          <Select label="Purchase order" options={orderOptions} value={form.po_id} onChange={set("po_id")} description="The bill is checked against what was received." />
        </div>
        {problems.length > 0 ? (
          <Banner tone="danger" title="Check the bill">
            <ul className="list-disc pl-5">
              {problems.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          </Banner>
        ) : null}
        {add.error ? <ApiErrorView error={add.error} /> : null}
      </div>
    </Dialog>
  );
}

type Ask = null | { action: "hold" | "reject" | "void" | "reopen"; title: string; description: string; label: string };

const ASKS: Record<NonNullable<Ask>["action"], Omit<NonNullable<Ask>, "action">> = {
  hold: { title: "Put the bill on hold", description: "Nobody approves or pays it until someone releases the hold.", label: "Hold" },
  reject: { title: "Reject the bill", description: "It will never be paid. The supplier can send a corrected bill.", label: "Reject" },
  void: { title: "Void the approval", description: "The approved bill will never be paid (for example a credit note replaced it).", label: "Void" },
  reopen: { title: "Take the approval back", description: "The bill goes back to people for a new approval; the earlier approvals no longer count.", label: "Take back" },
};

function BillPanel({ billId, onClose }: { billId: string; onClose: () => void }) {
  const me = useMe();
  const { api, protect } = useRuntime();
  const q = useCellQuery(KEYS.bill(billId), (a) => a.payables.bill(billId));
  const [ask, setAsk] = useState<Ask>(null);
  const [fileError, setFileError] = useState<unknown>(null);
  const approve = useCellMutation((a, v: number) => a.payables.approveBill(billId, v), {
    invalidate: ALL,
    success: (b) => (b.status === "APPROVED" ? "Bill approved" : "Your approval is recorded; a second person approves it now"),
  });
  const act = useCellMutation(
    (a, v: { action: AP.BillAction; reason?: string; version: number }) => a.payables.billAction(billId, v.action, { reason: v.reason, expected_version: v.version }),
    { invalidate: ALL, success: "Done", onSuccess: () => setAsk(null) },
  );

  async function openFile(b: AP.BillDetail) {
    if (!b.document_id) return;
    setFileError(null);
    try {
      const blob = await protect(() => api.payables.document(b.document_id as string));
      saveBlob(blob, `${b.reference.replace(/[^\w.-]+/g, "_")}${blob.type === "application/pdf" ? ".pdf" : blob.type === "image/png" ? ".png" : ".jpg"}`);
    } catch (e) {
      setFileError(e);
    }
  }

  return (
    <SidePanel isOpen onOpenChange={(o) => !o && onClose()} title="Bill" subtitle={q.data ? `${q.data.supplier_name ?? q.data.vendor} · ${q.data.reference}` : undefined}>
      <QueryView query={q}>
        {(b) => {
          const blocker = approveBlocker(b, me);
          const open = b.status === "PENDING" || b.status === "AWAITING_APPROVAL";
          return (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center gap-2">
                <Pill map={BILL_STATUS} value={b.status} />
                <span className="text-lg font-semibold">{money(b.amount, b.currency)}</span>
              </div>
              <KeyValues
                items={[
                  ["Supplier", b.supplier_name ?? `${b.vendor} (not in the supplier list)`],
                  ["Bill number", <span key="r" className="font-mono">{b.reference}</span>],
                  ["Bill date", b.issue_date ? <CalendarDate key="i" value={b.issue_date} /> : "—"],
                  ["Due", b.due_date ? <CalendarDate key="d" value={b.due_date} /> : "—"],
                  ["Subtotal / tax", b.subtotal ? `${money(b.subtotal, b.currency)} + ${money(b.tax_amount, b.currency)}` : "—"],
                  ["Purchase order", b.po_number ?? "—"],
                  ["For", b.description ?? "—"],
                  ["Added by", <CopyId key="c" value={b.created_by} label="person" />],
                ]}
              />
              <section className="space-y-2">
                <h3 className="text-sm font-semibold">Checks</h3>
                <Checks checks={b.checks} />
              </section>
              {open ? (
                <section className="space-y-2">
                  <h3 className="text-sm font-semibold">Approval</h3>
                  <p className="text-sm">
                    {b.approvals_needed === 2 ? "Two different people approve this bill." : "One person approves this bill."}{" "}
                    {b.approvals.length ? `${b.approvals.length} approved so far; ${approvalsLeft(b)} more needed.` : ""}
                  </p>
                  {blocker ? <p className="text-sm text-ink-muted">{blocker}</p> : null}
                  <div className="flex flex-wrap gap-2">
                    <Button isDisabled={blocker !== null} pending={approve.isPending} onPress={() => approve.mutate(b.version)}>
                      Approve
                    </Button>
                    <Button variant="secondary" onPress={() => setAsk({ action: "hold", ...ASKS.hold })}>
                      Hold
                    </Button>
                    <Button variant="secondary" onPress={() => setAsk({ action: "reject", ...ASKS.reject })}>
                      Reject
                    </Button>
                    <Button variant="ghost" pending={act.isPending && act.variables?.action === "recheck"} onPress={() => act.mutate({ action: "recheck", version: b.version })}>
                      Check again
                    </Button>
                  </div>
                  {approve.error ? <ApiErrorView error={approve.error} /> : null}
                </section>
              ) : null}
              {b.status === "ON_HOLD" ? (
                <section className="space-y-2">
                  <Banner tone="warn" title="On hold">
                    {b.hold_reason}
                  </Banner>
                  <div className="flex gap-2">
                    <Button pending={act.isPending} onPress={() => act.mutate({ action: "release", version: b.version })}>
                      Release the hold
                    </Button>
                    <Button variant="secondary" onPress={() => setAsk({ action: "reject", ...ASKS.reject })}>
                      Reject
                    </Button>
                  </div>
                </section>
              ) : null}
              {b.status === "APPROVED" ? (
                <section className="space-y-2">
                  <p className="text-sm">
                    Approved by {b.approved_by_type === "AGENT" ? "an agent within its mandate" : "people"}
                    {b.approved_at ? (
                      <>
                        {" "}
                        on <DateTime value={b.approved_at} />
                      </>
                    ) : null}
                    . It is paid from the Payments tab.
                  </p>
                  {b.approved_action_id ? <CopyId value={b.approved_action_id} label="signed action" /> : null}
                  <div className="flex flex-wrap gap-2">
                    <Button variant="secondary" onPress={() => setAsk({ action: "hold", ...ASKS.hold })}>
                      Hold
                    </Button>
                    <Button variant="secondary" onPress={() => setAsk({ action: "reopen", ...ASKS.reopen })}>
                      Take the approval back
                    </Button>
                    <Button variant="secondary" onPress={() => setAsk({ action: "void", ...ASKS.void })}>
                      Void
                    </Button>
                  </div>
                </section>
              ) : null}
              {b.close_reason ? (
                <Banner tone="info" title={b.status === "VOIDED" ? "Voided" : "Rejected"}>
                  {b.close_reason}
                </Banner>
              ) : null}
              {act.error && !ask ? <ApiErrorView error={act.error} /> : null}
              {b.document_id ? (
                <div className="space-y-2">
                  <Button variant="ghost" size="sm" icon={<FileText aria-hidden className="size-4" />} onPress={() => void openFile(b)}>
                    Download the bill&apos;s file
                  </Button>
                  {fileError ? <ApiErrorView error={fileError} /> : null}
                </div>
              ) : null}
              {b.approved_at ? <AuditCheck kind="bills" id={b.bill_id} history={b.history} /> : null}
              <section className="space-y-2">
                <h3 className="text-sm font-semibold">History</h3>
                <History events={b.history} />
              </section>
              {ask ? (
                <ReasonDialog
                  isOpen
                  title={ask.title}
                  description={ask.description}
                  action={ask.label}
                  pending={act.isPending}
                  error={act.error}
                  onClose={() => {
                    act.reset();
                    setAsk(null);
                  }}
                  onSubmit={(reason) => act.mutate({ action: ask.action, reason, version: b.version })}
                />
              ) : null}
            </div>
          );
        }}
      </QueryView>
    </SidePanel>
  );
}
