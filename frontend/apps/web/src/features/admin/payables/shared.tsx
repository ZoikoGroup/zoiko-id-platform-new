"use client";

import type { Payables as AP } from "@zoiko/api-client";
import { Badge, Banner, Button, CopyId, DateTime, Dialog, TextField } from "@zoiko/ui";
import { useState } from "react";

import { ApiErrorView } from "@/lib/cell";
import { useRuntime } from "@/lib/runtime";

import { calendarDate, checkTone } from "./payables-logic";

export const KEYS = {
  policy: ["admin", "payables", "policy"],
  bills: ["admin", "payables", "bills"],
  bill: (id: string) => ["admin", "payables", "bill", id],
  suppliers: ["admin", "payables", "suppliers"],
  supplier: (id: string) => ["admin", "payables", "supplier", id],
  bankChanges: ["admin", "payables", "bank-changes"],
  orders: ["admin", "payables", "orders"],
  order: (id: string) => ["admin", "payables", "order", id],
  batches: ["admin", "payables", "batches"],
  batch: (id: string) => ["admin", "payables", "batch", id],
} as const;

/** Everything the payables screens read, to refresh after any change (a change to one bill moves lists, suppliers and batches). */
export const ALL = [["admin", "payables"]];

/** The signed-in person's principal id, to explain "you added this" before the cell refuses it. */
export function useMe(): string | undefined {
  const { session } = useRuntime();
  return session?.authenticated ? session.subject.sub : undefined;
}

export function Pill({ map, value }: { map: Record<string, { label: string; tone: "ok" | "warn" | "danger" | "info" | "neutral" | "brand" }>; value: string }) {
  const s = map[value] ?? { label: value, tone: "neutral" as const };
  return (
    <Badge tone={s.tone} size="xs">
      {s.label}
    </Badge>
  );
}

export function Checks({ checks }: { checks: AP.Check[] }) {
  if (checks.length === 0) return <p className="text-sm text-ok-fg">Every check passed.</p>;
  return (
    <ul className="space-y-2">
      {checks.map((c) => (
        <li key={c.code} className="flex items-start gap-2 text-sm">
          <Badge tone={checkTone(c.severity)} size="xs">
            {c.severity === "BLOCK" ? "Blocks" : c.severity === "PEOPLE" ? "People decide" : "Note"}
          </Badge>
          <span>{c.text}</span>
        </li>
      ))}
    </ul>
  );
}

const EVENT_WORDS: Record<string, string> = {
  ADDED: "Added",
  EDITED: "Corrected",
  RECHECKED: "Checked again",
  SENT_TO_PEOPLE: "An agent sent it to people",
  AUDIT_PASSED: "Audit check passed",
  AUDIT_FLAGGED: "Audit check: needs a look",
  FIRST_APPROVAL: "First approval",
  APPROVED: "Approved",
  HELD: "Put on hold",
  RELEASED: "Hold released",
  REJECTED: "Rejected",
  VOIDED: "Voided",
  REOPENED: "Approval taken back",
  BATCHED: "Put in a payment batch",
  SCHEDULED: "Payment released",
  PAID: "Paid",
  UNSCHEDULED: "Taken out of a payment",
  RETURNED_TO_AGENT: "Sent back to New",
  SUPPLIER_LINKED: "Linked to the supplier list",
  REQUESTED: "Asked for",
  ORDERED: "Ordered",
  RECEIVED: "Goods received",
  CLOSED: "Closed",
  CANCELLED: "Cancelled",
};

/** A calendar date from the cell (YYYY-MM-DD), shown as written: no time, no time-zone shift. */
export function CalendarDate({ value }: { value: string }) {
  return (
    <time dateTime={value.slice(0, 10)} className="tabular">
      {calendarDate(value)}
    </time>
  );
}

export function History({ events }: { events: AP.HistoryEvent[] }) {
  if (events.length === 0) return <p className="text-sm text-ink-muted">Nothing recorded yet.</p>;
  return (
    <ol className="space-y-3 border-l border-line pl-4">
      {events.map((e, i) => (
        <li key={`${e.at}-${i}`} className="text-sm">
          <div className="font-medium">{EVENT_WORDS[e.event] ?? e.event}</div>
          <div className="flex flex-wrap items-center gap-2 text-xs text-ink-muted">
            <DateTime value={e.at} />
            {e.actor ? <CopyId value={e.actor} label={e.actor_type === "AGENT" ? "agent" : "person"} /> : null}
            {e.actor_type === "AGENT" ? (
              <Badge tone="brand" size="xs">
                Agent
              </Badge>
            ) : null}
            {e.action_id ? <CopyId value={e.action_id} label="signed action" /> : null}
          </div>
          {e.reason ? <div className="mt-1 text-xs">{e.reason}</div> : null}
        </li>
      ))}
    </ol>
  );
}

/** Asks for a reason before an action that needs one (reject, hold, block, cancel). */
export function ReasonDialog({
  isOpen,
  title,
  description,
  action,
  required = true,
  pending,
  error,
  onClose,
  onSubmit,
}: {
  isOpen: boolean;
  title: string;
  description: string;
  action: string;
  required?: boolean;
  pending: boolean;
  error: unknown;
  onClose: () => void;
  onSubmit: (reason: string) => void;
}) {
  const [reason, setReason] = useState("");
  const [missing, setMissing] = useState(false);
  return (
    <Dialog
      isOpen={isOpen}
      onOpenChange={(o) => {
        if (!o && !pending) {
          setReason("");
          setMissing(false);
          onClose();
        }
      }}
      title={title}
      description={description}
      size="sm"
      footer={
        <>
          <Button variant="secondary" isDisabled={pending} onPress={onClose}>
            Cancel
          </Button>
          <Button
            pending={pending}
            onPress={() => {
              if (required && !reason.trim()) return setMissing(true);
              onSubmit(reason.trim());
            }}
          >
            {action}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <TextField label="Reason" multiline rows={3} isRequired={required} value={reason} onChange={setReason} errorMessage={missing ? "Write why." : undefined} />
        {error ? <ApiErrorView error={error} /> : null}
      </div>
    </Dialog>
  );
}

export function NothingMovesMoney() {
  return (
    <Banner tone="info" title="Nothing here moves money">
      Bills are approved here and paid by your bank. A released payment batch gives you a bank file (ISO 20022 pain.001 or CSV) to upload to your bank;
      you then record the payment here.
    </Banner>
  );
}
