"use client";

import type { PayableBill, PurchaseRequest } from "@zoiko/api-client";
import { Badge, Banner, Button, Card, CopyId, DataTable, Dialog, EmptyState, StatusBadge, TextField, type Column } from "@zoiko/ui";
import { FileText, Plus, ShoppingCart } from "lucide-react";
import { useState } from "react";

import { ApiErrorView, QueryView, useCellMutation, useCellQuery } from "@/lib/cell";

import { billBody, billProblems } from "./registers-logic";

const BILLS_KEY = ["admin", "agents", "bills"];
const REQUESTS_KEY = ["admin", "agents", "purchase-requests"];

const billColumns: Column<PayableBill>[] = [
  { key: "vendor", header: "Vendor", pinned: true, render: (b) => b.vendor, sortValue: (b) => b.vendor },
  { key: "reference", header: "Reference", render: (b) => <span className="font-mono text-xs">{b.reference}</span> },
  { key: "amount", header: "Amount", align: "end", render: (b) => `${b.amount} ${b.currency}` },
  { key: "status", header: "Status", render: (b) => (b.status === "APPROVED" ? <Badge tone="ok" size="xs">Approved</Badge> : <Badge tone="neutral" size="xs">Waiting for approval</Badge>) },
  { key: "by", header: "Approved by agent", render: (b) => (b.approved_by ? <CopyId value={b.approved_by} label="agent" /> : "—"), defaultHidden: true },
  { key: "action", header: "Receipt", render: (b) => (b.approved_action_id ? <CopyId value={b.approved_action_id} label="tool action" /> : "—"), defaultHidden: true },
];

const requestColumns: Column<PurchaseRequest>[] = [
  { key: "vendor", header: "Vendor", pinned: true, render: (r) => r.vendor, sortValue: (r) => r.vendor },
  { key: "what", header: "What", render: (r) => r.description },
  { key: "amount", header: "Amount", align: "end", render: (r) => `${r.amount} ${r.currency}` },
  { key: "status", header: "Status", render: (r) => <StatusBadge state={r.status} kind="Purchase request" /> },
  { key: "agent", header: "Requested by agent", render: (r) => <CopyId value={r.requested_by} label="agent" />, defaultHidden: true },
  { key: "mandate", header: "Mandate", render: (r) => (r.mandate_id ? <CopyId value={r.mandate_id} label="mandate" /> : "—"), defaultHidden: true },
  { key: "action", header: "Receipt", render: (r) => <CopyId value={r.action_id} label="tool action" />, defaultHidden: true },
];

/** The two registers the platform runs its own agent tools against: bills an agent may approve, and purchase requests an agent recorded. Nothing here moves money. */
export function RegistersSection() {
  const bills = useCellQuery(BILLS_KEY, (api) => api.agents.bills());
  const requests = useCellQuery(REQUESTS_KEY, (api) => api.agents.purchaseRequests());
  const [adding, setAdding] = useState(false);
  return (
    <div className="space-y-4">
      <Banner tone="info" title="What agents can do here">
        An agent that holds the <span className="font-mono text-xs">invoices.approve</span> tool can approve one of these bills, once. An agent with{" "}
        <span className="font-mono text-xs">purchases.create</span> and a mandate can record a purchase request. Neither moves money, and every change has a signed receipt.
      </Banner>
      <Card
        padded={false}
        title="Vendor bills"
        description="Add the bills an agent may approve. Only a person adds a bill; an agent never does."
        actions={
          <Button size="sm" icon={<Plus aria-hidden className="size-4" />} onPress={() => setAdding(true)}>
            Add bill
          </Button>
        }
      >
        <QueryView query={bills}>
          {(data) => (
            <DataTable
              caption="Vendor bills"
              columns={billColumns}
              rows={data.bills}
              rowKey={(b) => b.bill_id}
              empty={
                <EmptyState icon={FileText} title="No bills yet">
                  Add a bill, then ask an agent that holds the invoices.approve tool to approve it.
                </EmptyState>
              }
            />
          )}
        </QueryView>
      </Card>
      <Card padded={false} title="Purchase requests" description="Recorded by agents with the purchases.create tool, against a mandate.">
        <QueryView query={requests}>
          {(data) => (
            <DataTable
              caption="Purchase requests"
              columns={requestColumns}
              rows={data.purchase_requests}
              rowKey={(r) => r.request_id}
              empty={
                <EmptyState icon={ShoppingCart} title="No purchase requests yet">
                  They appear here when an agent records one.
                </EmptyState>
              }
            />
          )}
        </QueryView>
      </Card>
      <AddBillDialog isOpen={adding} onClose={() => setAdding(false)} />
    </div>
  );
}

function AddBillDialog({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) {
  const [vendor, setVendor] = useState("");
  const [reference, setReference] = useState("");
  const [amount, setAmount] = useState("");
  const [currency, setCurrency] = useState("GBP");
  const [problems, setProblems] = useState<string[]>([]);
  const add = useCellMutation((api, body: ReturnType<typeof billBody>) => api.agents.addBill(body), {
    invalidate: [BILLS_KEY],
    success: "Bill added",
    onSuccess: () => close(true),
  });

  function close(done = false) {
    if (add.isPending) return;
    if (done) {
      setVendor("");
      setReference("");
      setAmount("");
    }
    setProblems([]);
    add.reset();
    onClose();
  }

  function submit() {
    const form = { vendor, reference, amount, currency };
    const found = billProblems(form);
    setProblems(found);
    if (found.length === 0) add.mutate(billBody(form));
  }

  return (
    <Dialog
      isOpen={isOpen}
      onOpenChange={(o) => !o && close()}
      title="Add vendor bill"
      description="The bill waits until an agent with the approval tool approves it."
      size="md"
      footer={
        <>
          <Button variant="secondary" isDisabled={add.isPending} onPress={() => close()}>
            Cancel
          </Button>
          <Button pending={add.isPending} onPress={submit}>
            Add bill
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <TextField label="Vendor" isRequired value={vendor} onChange={setVendor} />
        <TextField label="Bill reference" isRequired mono value={reference} onChange={setReference} description="The vendor's own number. One vendor cannot have two bills with the same reference." />
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField label="Amount" isRequired mono value={amount} onChange={setAmount} placeholder="250.00" />
          <TextField label="Currency" isRequired mono value={currency} onChange={setCurrency} />
        </div>
        {problems.length > 0 ? (
          <Banner tone="danger" title="Check the bill">
            {problems.join(" ")}
          </Banner>
        ) : null}
        {add.error ? <ApiErrorView error={add.error} /> : null}
      </div>
    </Dialog>
  );
}
