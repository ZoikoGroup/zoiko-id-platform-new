"use client";

import type { VerifyApiLogoPending } from "@zoiko/api-client";
import { Banner, Button, Card, EmptyState, TextField } from "@zoiko/ui";
import { Image as ImageIcon } from "lucide-react";
import { useState } from "react";

import { ApiErrorView, useCellMutation, useCellQuery } from "@/lib/op";

import { COMMERCIAL_KEY } from "./keys";
import { canReject } from "./verify-logos-logic";

const KEY = [...COMMERCIAL_KEY, "verify-logos"];
const when = (iso: string): string => new Date(iso).toLocaleString("en-GB");

/** Company logos waiting to be shown to the public on a verification page (CR-166). Look at the picture itself: an approval is bound to exactly these bytes, so a logo that was swapped after
 * you looked cannot be approved by mistake. Reject with a reason the company can read. */
export function VerifyLogosView() {
  const list = useCellQuery(KEY, (api) => api.commercial.verifyLogos());
  return (
    <Card title="Verify API logos waiting for approval" description="A logo is shown to real customers only after you approve it. Check that it is the company's own logo and is fit to show to the public.">
      {list.isPending ? (
        <p className="text-sm text-ink-muted">Loading…</p>
      ) : list.error ? (
        <ApiErrorView error={list.error} title="The logos could not be loaded" onRetry={() => void list.refetch()} />
      ) : list.data.items.length === 0 ? (
        <EmptyState title="Nothing waiting" icon={ImageIcon} compact>
          No company logo is waiting for approval.
        </EmptyState>
      ) : (
        <div className="space-y-4">
          {list.data.items.map((l) => (
            <LogoPanel key={`${l.application_id}:${l.digest}`} l={l} />
          ))}
        </div>
      )}
    </Card>
  );
}

function LogoPanel({ l }: { l: VerifyApiLogoPending }) {
  const [note, setNote] = useState("");
  const opts = { invalidate: [KEY] };
  const approve = useCellMutation<void, unknown>((api) => api.commercial.decideVerifyLogo(l.application_id, l.digest, true, note), { ...opts, success: "Approved. Customers will see it." });
  const reject = useCellMutation<void, unknown>((api) => api.commercial.decideVerifyLogo(l.application_id, l.digest, false, note), { ...opts, success: "Rejected. The company reads the reason." });
  const busy = approve.isPending || reject.isPending;
  const error = approve.error ?? reject.error;
  return (
    <section aria-label={`Logo from ${l.application_name}`} className="space-y-3 rounded-lg border border-border p-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium text-ink">{l.application_name}</span>
        <span className="font-mono text-xs text-ink-muted">{l.tenant_id}</span>
        <span className="text-xs text-ink-muted">Uploaded {when(l.uploaded_at)}</span>
      </div>
      <div className="inline-block rounded-md border border-border bg-white p-3">
        <img src={`data:image/jpeg;base64,${l.image_base64}`} alt={`Logo uploaded by ${l.application_name}`} className="h-10 w-auto max-w-[180px] object-contain" />
      </div>
      <p className="font-mono text-[11px] text-ink-muted">Picture fingerprint {l.digest.slice(0, 16)}…</p>
      <TextField label="Reason (required to reject; the company reads it)" value={note} onChange={setNote} />
      <div className="flex flex-wrap gap-2">
        <Button size="sm" isDisabled={busy} pending={approve.isPending} onPress={() => approve.mutate(undefined)}>
          Approve
        </Button>
        <Button size="sm" variant="secondary" isDisabled={busy || !canReject(note)} pending={reject.isPending} onPress={() => reject.mutate(undefined)}>
          Reject
        </Button>
      </div>
      {error ? <ApiErrorView error={error} title="That was not recorded" onRetry={() => (approve.reset(), reject.reset())} /> : <Banner tone="info" title="Approval is for this exact picture">If the company uploads a different one, it waits for a new decision.</Banner>}
    </section>
  );
}
