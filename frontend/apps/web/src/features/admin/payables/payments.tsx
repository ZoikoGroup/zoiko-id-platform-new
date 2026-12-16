"use client";

import type { Payables as AP } from "@zoiko/api-client";
import { Badge, Banner, Button, Card, Checkbox, CopyId, DataTable, DateTime, Dialog, EmptyState, KeyValues, SidePanel, TextField, type Column } from "@zoiko/ui";
import { Banknote, Download } from "lucide-react";
import { useMemo, useState } from "react";

import { ApiErrorView, QueryView, useCellMutation, useCellQuery } from "@/lib/cell";
import { useRuntime } from "@/lib/runtime";

import { BATCH_STATUS, BILL_STATUS, batchPickProblem, money, releaseBlocker, saveBlob, sumAmounts } from "./payables-logic";
import { ALL, CalendarDate, KEYS, NothingMovesMoney, Pill, ReasonDialog, useMe } from "./shared";

const batchColumns: Column<AP.Batch>[] = [
  { key: "prepared", header: "Prepared", pinned: true, render: (b) => <DateTime value={b.prepared_at} />, sortValue: (b) => b.prepared_at },
  { key: "bills", header: "Bills", align: "end", render: (b) => b.bill_count },
  { key: "total", header: "Total", align: "end", render: (b) => money(b.total, b.currency), sortValue: (b) => Number(b.total) },
  { key: "pay_on", header: "Pay on", render: (b) => (b.pay_on ? <CalendarDate value={b.pay_on} /> : "As soon as possible") },
  { key: "status", header: "Status", render: (b) => <Pill map={BATCH_STATUS} value={b.status} /> },
  { key: "by", header: "Prepared by", render: (b) => (b.prepared_by_type === "AGENT" ? <Badge tone="brand" size="xs">Agent</Badge> : "A person"), defaultHidden: true },
];

export function PaymentsSection({ canPrepare = true }: { canPrepare?: boolean } = {}) {
  const [open, setOpen] = useState<string | null>(null);
  const batches = useCellQuery(KEYS.batches, (a) => a.payables.batches());
  return (
    <div className="space-y-4">
      <NothingMovesMoney />
      {canPrepare ? <ReadyToPay onPrepared={setOpen} /> : null}
      <Card padded={false} title="Payment batches" description="Prepared by one person (or an agent), released by a different person who approved none of its bills.">
        <QueryView query={batches}>
          {(data) => (
            <DataTable
              caption="Payment batches"
              columns={batchColumns}
              rows={data.batches}
              rowKey={(b) => b.batch_id}
              onRowAction={(b) => setOpen(b.batch_id)}
              selectedKey={open}
              empty={
                <EmptyState icon={Banknote} title="No payment batches yet">
                  Pick approved bills above and prepare a batch.
                </EmptyState>
              }
            />
          )}
        </QueryView>
      </Card>
      {open ? <BatchPanel batchId={open} onClose={() => setOpen(null)} /> : null}
    </div>
  );
}

function ReadyToPay({ onPrepared }: { onPrepared: (id: string) => void }) {
  const bills = useCellQuery(KEYS.bills, (a) => a.payables.bills());
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [payOn, setPayOn] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const approved = useMemo(
    () => (bills.data?.bills ?? []).filter((b) => b.status === "APPROVED").sort((a, b) => (a.due_date ?? "9999").localeCompare(b.due_date ?? "9999")),
    [bills.data],
  );
  const chosen = approved.filter((b) => picked.has(b.bill_id));
  const prepare = useCellMutation((a, body: AP.BatchIn) => a.payables.prepareBatch(body), {
    invalidate: ALL,
    success: "Batch prepared. A different person releases it.",
    onSuccess: (b) => {
      setPicked(new Set());
      setPayOn("");
      onPrepared(b.batch_id);
    },
  });
  const toggle = (id: string) =>
    setPicked((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const columns: Column<AP.Bill>[] = [
    {
      key: "pick",
      header: "Pay",
      pinned: true,
      render: (b) => <Checkbox aria-label={`Pay ${b.reference}`} isSelected={picked.has(b.bill_id)} onChange={() => toggle(b.bill_id)} />,
    },
    { key: "supplier", header: "Supplier", render: (b) => b.supplier_name ?? b.vendor },
    { key: "reference", header: "Bill number", render: (b) => <span className="font-mono text-xs">{b.reference}</span> },
    { key: "due", header: "Due", render: (b) => (b.due_date ? <CalendarDate value={b.due_date} /> : "—"), sortValue: (b) => b.due_date ?? "" },
    { key: "amount", header: "Amount", align: "end", render: (b) => money(b.amount, b.currency) },
  ];
  return (
    <Card padded={false} title="Approved bills, ready to pay" description="Pick bills in one currency. Bills from a supplier whose bank details are new and still on hold cannot be paid yet.">
      <QueryView query={bills}>
        {() => (
          <>
            <DataTable
              caption="Approved bills"
              columns={columns}
              rows={approved}
              rowKey={(b) => b.bill_id}
              empty={
                <EmptyState icon={Banknote} title="Nothing approved to pay">
                  Approved bills appear here.
                </EmptyState>
              }
            />
            {approved.length > 0 ? (
              <div className="flex flex-wrap items-end gap-3 border-t border-line p-4">
                <TextField label="Pay on" type="date" value={payOn} onChange={setPayOn} description="Leave empty for as soon as possible." />
                <div className="text-sm">
                  {chosen.length} bill{chosen.length === 1 ? "" : "s"} · {chosen[0] ? money(sumAmounts(chosen.map((b) => b.amount)), chosen[0].currency) : "—"}
                </div>
                <Button
                  pending={prepare.isPending}
                  onPress={() => {
                    const why = batchPickProblem(chosen);
                    setProblem(why);
                    if (!why) prepare.mutate({ bill_ids: chosen.map((b) => b.bill_id), pay_on: payOn || undefined });
                  }}
                >
                  Prepare a payment batch
                </Button>
              </div>
            ) : null}
            {problem ? (
              <div className="px-4 pb-4">
                <Banner tone="danger" title="Check the bills">
                  {problem}
                </Banner>
              </div>
            ) : null}
            {prepare.error ? (
              <div className="px-4 pb-4">
                <ApiErrorView error={prepare.error} />
              </div>
            ) : null}
          </>
        )}
      </QueryView>
    </Card>
  );
}

function BatchPanel({ batchId, onClose }: { batchId: string; onClose: () => void }) {
  const me = useMe();
  const { api, protect } = useRuntime();
  const q = useCellQuery(KEYS.batch(batchId), (a) => a.payables.batch(batchId));
  // who approved each bill: a releaser must have approved none of them
  const bills = useCellQuery(KEYS.bills, (a) => a.payables.bills());
  const [ask, setAsk] = useState(false);
  const [paying, setPaying] = useState(false);
  const [ref, setRef] = useState("");
  const [fileError, setFileError] = useState<unknown>(null);
  const [exporting, setExporting] = useState<"PAIN001" | "CSV" | null>(null);
  const release = useCellMutation((a, v: number) => a.payables.releaseBatch(batchId, v), { invalidate: ALL, success: "Released. Download the bank file next." });
  const act = useCellMutation(
    (a, v: { action: "paid" | "cancel"; bank_reference?: string; reason?: string; version: number }) =>
      a.payables.batchAction(batchId, v.action, { bank_reference: v.bank_reference, reason: v.reason, expected_version: v.version }),
    {
      invalidate: ALL,
      success: (b) => (b.status === "PAID" ? "Recorded as paid" : "Batch cancelled; its bills are back to approved"),
      onSuccess: () => {
        setAsk(false);
        setPaying(false);
        setRef("");
      },
    },
  );
  async function download(format: "PAIN001" | "CSV", b: AP.BatchDetail) {
    setFileError(null);
    setExporting(format);
    try {
      const blob = await protect(() => api.payables.exportBatch(batchId, format));
      saveBlob(blob, `payment-${b.batch_id.slice(0, 8)}.${format === "CSV" ? "csv" : "xml"}`);
      await q.refetch();
    } catch (e) {
      setFileError(e);
    } finally {
      setExporting(null);
    }
  }
  const approversOf = (billId: string): string[] => {
    const b = bills.data?.bills.find((x) => x.bill_id === billId);
    return [b?.approved_by_type === "HUMAN" ? b.approved_by : null, ...(b?.approvals ?? []).map((a) => a.approver)].filter((x): x is string => Boolean(x));
  };
  return (
    <SidePanel isOpen onOpenChange={(o) => !o && onClose()} title="Payment batch" subtitle={q.data ? money(q.data.total, q.data.currency) : undefined}>
      <QueryView query={q}>
        {(b) => {
          const blocker = releaseBlocker(b, me, approversOf);
          return (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center gap-2">
                <Pill map={BATCH_STATUS} value={b.status} />
                <span className="text-lg font-semibold">{money(b.total, b.currency)}</span>
              </div>
              <KeyValues
                items={[
                  ["Bills", b.bill_count],
                  ["Pay on", b.pay_on ? <CalendarDate key="p" value={b.pay_on} /> : "As soon as possible"],
                  ["Prepared by", <CopyId key="by" value={b.prepared_by} label={b.prepared_by_type === "AGENT" ? "agent" : "person"} />],
                  ["Released by", b.released_by ? <CopyId key="r" value={b.released_by} label="person" /> : "—"],
                  ["Bank file", b.exported_format ? `${b.exported_format === "PAIN001" ? "ISO 20022 pain.001" : "CSV"}, downloaded` : "—"],
                  ["Bank reference", b.bank_reference ?? "—"],
                ]}
              />
              <section className="space-y-2">
                <h3 className="text-sm font-semibold">Bills in this batch</h3>
                <ul className="space-y-2 text-sm">
                  {b.items.map((i) => (
                    <li key={i.bill_id} className={i.live ? "" : "text-ink-muted line-through"}>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span>
                          {i.supplier_name} · <span className="font-mono text-xs">{i.reference}</span>
                        </span>
                        <span>{money(i.amount, i.currency)}</span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-xs text-ink-muted">
                        <span className="font-mono">{i.bank_masked ?? "no bank account"}</span>
                        <Pill map={BILL_STATUS} value={i.bill_status} />
                        {i.bank_changed ? (
                          <Badge tone="danger" size="xs">
                            Bank details changed since prepared
                          </Badge>
                        ) : null}
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
              {b.status === "DRAFT" ? (
                <section className="space-y-2">
                  {blocker ? <p className="text-sm text-ink-muted">{blocker}</p> : null}
                  <div className="flex flex-wrap gap-2">
                    <Button isDisabled={blocker !== null} pending={release.isPending} onPress={() => release.mutate(b.version)}>
                      Release for payment
                    </Button>
                    <Button variant="secondary" onPress={() => setAsk(true)}>
                      Cancel the batch
                    </Button>
                  </div>
                  {release.error ? <ApiErrorView error={release.error} /> : null}
                </section>
              ) : null}
              {b.status === "RELEASED" || b.status === "EXPORTED" ? (
                <section className="space-y-2">
                  <p className="text-sm">Download the bank file, upload it to your bank, and when the bank has paid, record it here.</p>
                  <div className="flex flex-wrap gap-2">
                    <Button variant="secondary" icon={<Download aria-hidden className="size-4" />} pending={exporting === "PAIN001"} onPress={() => void download("PAIN001", b)}>
                      Bank file (pain.001 XML)
                    </Button>
                    <Button variant="secondary" icon={<Download aria-hidden className="size-4" />} pending={exporting === "CSV"} onPress={() => void download("CSV", b)}>
                      Spreadsheet (CSV)
                    </Button>
                    {b.status === "EXPORTED" ? <Button onPress={() => setPaying(true)}>Record as paid</Button> : null}
                    <Button variant="ghost" onPress={() => setAsk(true)}>
                      Cancel the batch
                    </Button>
                  </div>
                  {b.status === "RELEASED" ? <p className="text-xs text-ink-muted">It is recorded as paid after its bank file is downloaded.</p> : null}
                  {fileError ? <ApiErrorView error={fileError} /> : null}
                </section>
              ) : null}
              {act.error && !ask && !paying ? <ApiErrorView error={act.error} /> : null}
              <Dialog
                isOpen={paying}
                onOpenChange={(o) => !o && !act.isPending && setPaying(false)}
                title="Record the payment"
                description="Every bill in the batch becomes paid. Do this only after the bank confirms the payment."
                size="sm"
                footer={
                  <>
                    <Button variant="secondary" isDisabled={act.isPending} onPress={() => setPaying(false)}>
                      Cancel
                    </Button>
                    <Button pending={act.isPending} onPress={() => act.mutate({ action: "paid", bank_reference: ref.trim() || undefined, version: b.version })}>
                      Record as paid
                    </Button>
                  </>
                }
              >
                <div className="space-y-3">
                  <TextField label="Bank's reference (optional)" mono value={ref} onChange={setRef} />
                  {act.error ? <ApiErrorView error={act.error} /> : null}
                </div>
              </Dialog>
              {ask ? (
                <ReasonDialog
                  isOpen
                  title="Cancel the payment batch"
                  description="Its bills go back to approved and can be put in a new batch. If the bank file was already sent, make sure the bank does not pay it."
                  action="Cancel the batch"
                  pending={act.isPending}
                  error={act.error}
                  onClose={() => {
                    act.reset();
                    setAsk(false);
                  }}
                  onSubmit={(reason) => act.mutate({ action: "cancel", reason, version: b.version })}
                />
              ) : null}
            </div>
          );
        }}
      </QueryView>
    </SidePanel>
  );
}
