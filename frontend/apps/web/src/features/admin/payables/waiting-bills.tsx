"use client";

import { Badge, Card } from "@zoiko/ui";
import { Receipt } from "lucide-react";
import Link from "next/link";

import { useCellQuery } from "@/lib/cell";

import { money } from "./payables-logic";
import { KEYS } from "./shared";

const SHOWN = 5;

/** CR-191: bills waiting for a person, shown in the Approvals inbox so a finance approver does not have to open Bills & Payments to find them.
 * Read-only: approving still happens on the bill, where the checks and history are. Shown only to someone who may read payables and only when
 * something waits; anyone else sees nothing. */
export function WaitingBillsCard() {
  const q = useCellQuery([...KEYS.bills, "AWAITING_APPROVAL"], (a) => a.payables.bills({ status: "AWAITING_APPROVAL" }));
  const bills = q.data?.bills ?? [];
  if (q.isError || bills.length === 0) return null;
  return (
    <Card
      title={`Bills waiting for approval (${bills.length})`}
      description="An agent could not approve these alone, or they are above the agent's limit. Whoever added a bill does not approve it."
      actions={
        <Link className="text-sm font-medium text-brand-600 underline" href="/admin/payables">
          Open Bills &amp; Payments
        </Link>
      }
    >
      <ul className="divide-y divide-border text-sm">
        {bills.slice(0, SHOWN).map((b) => (
          <li key={b.bill_id} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <span className="flex min-w-0 items-center gap-2">
              <Receipt aria-hidden="true" className="size-4 shrink-0 text-ink-muted" />
              <span className="truncate font-medium text-ink">{b.supplier_name ?? b.vendor}</span>
              <span className="font-mono text-xs text-ink-muted">{b.reference}</span>
            </span>
            <span className="flex items-center gap-2">
              <span className="tabular-nums text-ink">{money(b.amount, b.currency)}</span>
              {b.approvals_needed > 1 ? <Badge tone="warn">Two people</Badge> : null}
              {b.recommended_by ? <Badge tone="info">Agent sent it</Badge> : null}
            </span>
          </li>
        ))}
      </ul>
      {bills.length > SHOWN ? <p className="mt-2 text-xs text-ink-muted">And {bills.length - SHOWN} more in Bills &amp; Payments.</p> : null}
    </Card>
  );
}
