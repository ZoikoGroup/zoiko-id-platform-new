"use client";

import type { Payables as AP } from "@zoiko/api-client";
import { Badge, Banner, Button, Card, CopyId, DataTable, Dialog, EmptyState, KeyValues, Select, SidePanel, TextField, type Column } from "@zoiko/ui";
import { Plus, ShoppingCart, Upload } from "lucide-react";
import { useRef, useState } from "react";

import { pdfFirstPageToJpeg } from "@/features/account/idv/pdf-page";
import { ApiErrorView, QueryView, useCellMutation, useCellQuery } from "@/lib/cell";
import { useRuntime } from "@/lib/runtime";

import { AuditCheck } from "./audit-check";
import { ORDER_STATUS, cleanAmount, money, supplierByName, toBase64, uploadProblem } from "./payables-logic";
import { ALL, History, KEYS, Pill, ReasonDialog, useMe } from "./shared";

const columns: Column<AP.Order>[] = [
  { key: "po", header: "PO number", pinned: true, render: (o) => (o.po_number ? <span className="font-mono text-xs">{o.po_number}</span> : "—") },
  { key: "vendor", header: "Supplier", render: (o) => o.vendor, sortValue: (o) => o.vendor },
  { key: "what", header: "What", render: (o) => o.description },
  { key: "amount", header: "Amount", align: "end", render: (o) => money(o.amount, o.currency), sortValue: (o) => Number(o.amount) },
  { key: "received", header: "Received", align: "end", render: (o) => money(o.received_amount, o.currency) },
  { key: "status", header: "Status", render: (o) => <Pill map={ORDER_STATUS} value={o.status} /> },
  { key: "by", header: "Asked by", render: (o) => (o.requested_by_type === "AGENT" ? <Badge tone="brand" size="xs">Agent</Badge> : "A person"), defaultHidden: true },
];

export function OrdersSection({ canAsk = true }: { canAsk?: boolean } = {}) {
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const orders = useCellQuery(KEYS.orders, (a) => a.payables.orders());
  return (
    <div className="space-y-4">
      <Card
        padded={false}
        title="Purchase orders"
        description="A purchase is asked for, approved (by your purchase agent within its limit, otherwise by another person), ordered with a PO number and received. Its bills are checked against what was received."
        actions={
          canAsk ? (
            <Button size="sm" icon={<Plus aria-hidden className="size-4" />} onPress={() => setAdding(true)}>
              Ask for a purchase
            </Button>
          ) : undefined
        }
      >
        <QueryView query={orders}>
          {(data) => (
            <DataTable
              caption="Purchase orders"
              columns={columns}
              rows={data.orders}
              rowKey={(o) => o.request_id}
              onRowAction={(o) => setOpen(o.request_id)}
              selectedKey={open}
              empty={
                <EmptyState icon={ShoppingCart} title="No purchases yet">
                  Ask for one here. If you set up a purchase agent, it approves requests inside its limit.
                </EmptyState>
              }
            />
          )}
        </QueryView>
      </Card>
      <AddOrderDialog isOpen={adding} onClose={() => setAdding(false)} onAdded={setOpen} />
      {open ? <OrderPanel orderId={open} onClose={() => setOpen(null)} /> : null}
    </div>
  );
}

function AddOrderDialog({ isOpen, onClose, onAdded }: { isOpen: boolean; onClose: () => void; onAdded: (id: string) => void }) {
  const suppliers = useCellQuery(KEYS.suppliers, (a) => a.payables.suppliers(), { enabled: isOpen });
  const policy = useCellQuery(KEYS.policy, (a) => a.payables.policy(), { enabled: isOpen });
  const [f, setF] = useState({ supplier_id: "", vendor: "", description: "", amount: "", currency: "" });
  const [problem, setProblem] = useState<string | null>(null);
  const add = useCellMutation((a, body: AP.OrderIn) => a.payables.addOrder(body), {
    invalidate: ALL,
    success: (o) => (o.agent_run?.approved ? "The purchase agent approved it" : "Waiting for another person to approve"),
    onSuccess: (o) => {
      setF({ supplier_id: "", vendor: "", description: "", amount: "", currency: "" });
      setQuote(null);
      onClose();
      onAdded(o.request_id);
    },
  });
  const set = (k: keyof typeof f) => (v: string) => setF((x) => ({ ...x, [k]: v }));
  const { api, protect } = useRuntime();
  const [reading, setReading] = useState(false);
  const [quote, setQuote] = useState<string | null>(null);
  const [readError, setReadError] = useState<unknown>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  async function pick(file: File | undefined) {
    if (!file) return;
    const why = uploadProblem(file);
    if (why) return setReadError(new Error(why));
    setReadError(null);
    setReading(true);
    try {
      const isPdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name);
      const page = isPdf ? await pdfFirstPageToJpeg(file).catch(() => null) : null;
      const got = await protect(async () =>
        api.payables.readQuote({ file_name: file.name, content_base64: await toBase64(file), page_image_base64: page ? await toBase64(page) : null }),
      );
      const s = got.suggested;
      const known = s.vendor ? supplierByName(suppliers.data?.suppliers ?? [], s.vendor) : undefined;
      setF({ supplier_id: known?.supplier_id ?? "", vendor: known ? "" : (s.vendor ?? ""), description: s.description ?? "", amount: s.amount ?? "", currency: s.currency ?? "" });
      setQuote(
        got.read_fields.length
          ? `${file.name}: read ${got.read_fields.join(", ")}. Check each one.`
          : `${file.name}: ${got.ocr_available ? "nothing could be read" : "reading is not switched on"}, so type it.`,
      );
    } catch (e) {
      setReadError(e);
    } finally {
      setReading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }
  const currency = (f.currency || policy.data?.currency || "").toUpperCase();
  function submit() {
    const amount = cleanAmount(f.amount);
    if (!f.supplier_id && !f.vendor.trim()) return setProblem("Pick the supplier or type its name.");
    if (!f.description.trim()) return setProblem("Say what is being bought.");
    if (!/^\d+(\.\d{2})$/.test(amount) || Number(amount) <= 0) return setProblem("The amount is a number above zero, like 1200.50.");
    if (!/^[A-Z]{3}$/.test(currency)) return setProblem("The currency is three letters, like EUR or INR.");
    setProblem(null);
    add.mutate({ supplier_id: f.supplier_id || null, vendor: f.vendor.trim() || undefined, description: f.description.trim(), amount, currency });
  }
  return (
    <Dialog
      isOpen={isOpen}
      onOpenChange={(o) => !o && !add.isPending && onClose()}
      title="Ask for a purchase"
      description="Your purchase agent approves it at once if it is within the limit and passes the checks. Otherwise someone other than you approves it."
      footer={
        <>
          <Button variant="secondary" isDisabled={add.isPending} onPress={onClose}>
            Cancel
          </Button>
          <Button pending={add.isPending} onPress={submit}>
            Send for approval
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="rounded-lg border border-dashed border-line p-4 sm:col-span-2">
          <input ref={fileRef} type="file" accept="application/pdf,image/png,image/jpeg" className="sr-only" aria-label="Quote file" onChange={(e) => void pick(e.target.files?.[0])} />
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="secondary" size="sm" pending={reading} icon={<Upload aria-hidden className="size-4" />} onPress={() => fileRef.current?.click()}>
              Read from a quote (PDF, PNG or JPEG)
            </Button>
            <span className="text-sm text-ink-muted">{quote ?? "Fills the fields below. The file is scanned and not kept."}</span>
          </div>
          {readError ? <ApiErrorView error={readError} /> : null}
        </div>
        <Select
          label="Supplier"
          options={[{ id: "", label: "Not in the supplier list" }, ...(suppliers.data?.suppliers ?? []).map((s) => ({ id: s.supplier_id, label: s.name }))]}
          value={f.supplier_id}
          onChange={set("supplier_id")}
        />
        {!f.supplier_id ? <TextField label="Supplier name" value={f.vendor} onChange={set("vendor")} /> : <div />}
        <TextField label="What is being bought" isRequired multiline rows={2} value={f.description} onChange={set("description")} className="sm:col-span-2" />
        <TextField label="Amount" isRequired mono value={f.amount} onChange={set("amount")} placeholder="1200.00" />
        <TextField label="Currency" mono value={f.currency} onChange={(v) => set("currency")(v.toUpperCase())} placeholder={policy.data?.currency ?? "EUR"} />
        {problem ? (
          <Banner tone="danger" title="Check the purchase">
            {problem}
          </Banner>
        ) : null}
        {add.error ? <ApiErrorView error={add.error} /> : null}
      </div>
    </Dialog>
  );
}

function OrderPanel({ orderId, onClose }: { orderId: string; onClose: () => void }) {
  const me = useMe();
  const q = useCellQuery(KEYS.order(orderId), (a) => a.payables.order(orderId));
  const [ask, setAsk] = useState<null | "reject" | "cancel">(null);
  const [receiving, setReceiving] = useState(false);
  const [received, setReceived] = useState("");
  const [po, setPo] = useState("");
  const act = useCellMutation(
    (a, v: { action: AP.OrderAction; reason?: string; amount?: string; po_number?: string; version: number }) =>
      a.payables.orderAction(orderId, v.action, { reason: v.reason, amount: v.amount, po_number: v.po_number, expected_version: v.version }),
    {
      invalidate: ALL,
      success: "Done",
      onSuccess: () => {
        setAsk(null);
        setReceiving(false);
        setReceived("");
        setPo("");
      },
    },
  );
  return (
    <SidePanel isOpen onOpenChange={(o) => !o && onClose()} title="Purchase order" subtitle={q.data ? `${q.data.vendor} · ${q.data.description}` : undefined}>
      <QueryView query={q}>
        {(o) => {
          const mine = me !== undefined && o.requested_by === me && o.requested_by_type === "HUMAN";
          return (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center gap-2">
                <Pill map={ORDER_STATUS} value={o.status} />
                <span className="text-lg font-semibold">{money(o.amount, o.currency)}</span>
              </div>
              <KeyValues
                items={[
                  ["PO number", o.po_number ?? "Given when it is ordered"],
                  ["Received so far", money(o.received_amount, o.currency)],
                  ["Billed so far", money(o.billed, o.currency)],
                  ["Asked by", o.requested_by_type === "AGENT" ? <CopyId key="a" value={o.requested_by} label="agent" /> : <CopyId key="p" value={o.requested_by} label="person" />],
                  ["Mandate", o.mandate_id ? <CopyId key="m" value={o.mandate_id} label="mandate" /> : "—"],
                  ["Decision note", o.decided_reason ?? "—"],
                ]}
              />
              {o.status === "REQUESTED" ? (
                mine ? (
                  <p className="text-sm text-ink-muted">
                    You asked for this purchase, so another person with the right to approve purchases decides it.
                    {o.history.find((e) => e.event === "SENT_TO_PEOPLE")?.reason ? ` The purchase agent left it because: ${o.history.find((e) => e.event === "SENT_TO_PEOPLE")!.reason}` : ""}
                  </p>
                ) : (
                  <div className="flex gap-2">
                    <Button pending={act.isPending} onPress={() => act.mutate({ action: "approve", version: o.version })}>
                      Approve
                    </Button>
                    <Button variant="secondary" onPress={() => setAsk("reject")}>
                      Reject
                    </Button>
                  </div>
                )
              ) : null}
              {o.status === "APPROVED" ? (
                <div className="space-y-2">
                  <TextField label="Your own PO number (optional)" mono value={po} onChange={setPo} description="Leave empty and the next number is given." />
                  <Button pending={act.isPending} onPress={() => act.mutate({ action: "order", po_number: po.trim() || undefined, version: o.version })}>
                    Mark as ordered
                  </Button>
                </div>
              ) : null}
              {o.status === "ORDERED" || o.status === "PARTLY_RECEIVED" ? (
                <div className="flex flex-wrap gap-2">
                  <Button onPress={() => setReceiving(true)}>Record goods received</Button>
                  {o.status === "PARTLY_RECEIVED" ? (
                    <Button variant="secondary" pending={act.isPending} onPress={() => act.mutate({ action: "close", version: o.version })}>
                      Close: nothing more will arrive
                    </Button>
                  ) : null}
                </div>
              ) : null}
              {o.status === "RECEIVED" ? (
                <Button variant="secondary" pending={act.isPending} onPress={() => act.mutate({ action: "close", version: o.version })}>
                  Close the order
                </Button>
              ) : null}
              {["REQUESTED", "APPROVED", "ORDERED"].includes(o.status) ? (
                <Button variant="ghost" onPress={() => setAsk("cancel")}>
                  Cancel the purchase
                </Button>
              ) : null}
              {act.error && !ask && !receiving ? <ApiErrorView error={act.error} /> : null}
              {o.approved_at ? <AuditCheck kind="orders" id={o.request_id} history={o.history} /> : null}
              <section className="space-y-2">
                <h3 className="text-sm font-semibold">History</h3>
                <History events={o.history} />
              </section>
              <Dialog
                isOpen={receiving}
                onOpenChange={(x) => !x && !act.isPending && setReceiving(false)}
                title="Record goods received"
                description="The value of what arrived this time. Bills for this order are matched against the total received."
                size="sm"
                footer={
                  <>
                    <Button variant="secondary" isDisabled={act.isPending} onPress={() => setReceiving(false)}>
                      Cancel
                    </Button>
                    <Button pending={act.isPending} onPress={() => act.mutate({ action: "receive", amount: cleanAmount(received), version: o.version })}>
                      Record
                    </Button>
                  </>
                }
              >
                <div className="space-y-3">
                  <TextField label={`Value received (${o.currency})`} isRequired mono value={received} onChange={setReceived} />
                  {act.error ? <ApiErrorView error={act.error} /> : null}
                </div>
              </Dialog>
              {ask ? (
                <ReasonDialog
                  isOpen
                  title={ask === "reject" ? "Reject the purchase" : "Cancel the purchase"}
                  description={ask === "reject" ? "Whoever asked sees your reason." : "Nothing more is ordered or received against it."}
                  action={ask === "reject" ? "Reject" : "Cancel the purchase"}
                  pending={act.isPending}
                  error={act.error}
                  onClose={() => {
                    act.reset();
                    setAsk(null);
                  }}
                  onSubmit={(reason) => act.mutate({ action: ask, reason, version: o.version })}
                />
              ) : null}
            </div>
          );
        }}
      </QueryView>
    </SidePanel>
  );
}
