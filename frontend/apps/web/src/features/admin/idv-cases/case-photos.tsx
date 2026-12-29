"use client";

import { ApiError, type IdvCasePhoto, type IdvCasePhotoKind, type IdvCasePhotoOpened } from "@zoiko/api-client";
import { Badge, Banner, Button, DateTime, TextField } from "@zoiko/ui";
import { useState } from "react";

import { ApiErrorView, useCellMutation, useCellQuery } from "@/lib/cell";

const KIND: Record<IdvCasePhotoKind, string> = { record_document: "Front of the document", record_back: "Back of the document", record_selfie: "Live photograph" };

/** The photographs a company keeps of one identity check, for its owner and administrators. Listing is free; opening one needs a reason, which is recorded with who and when
 * before the image comes back. The image lives only in this component's state: press Hide, or leave the case, and it is gone. */
export function CasePhotos({ caseId }: { caseId: string }) {
  const key = ["idv", "photos", caseId];
  const q = useCellQuery(key, (api) => api.idv.photos(caseId));
  const [reason, setReason] = useState("");
  const [shown, setShown] = useState<IdvCasePhotoOpened | null>(null);
  const open = useCellMutation((api, p: IdvCasePhoto) => api.idv.openPhoto(caseId, p.media_id, reason.trim()), { invalidate: [key], onSuccess: (r) => setShown(r as IdvCasePhotoOpened) });
  // someone who is not an owner or administrator is told there is no such case: there is nothing to show them
  if (q.error instanceof ApiError && q.error.status === 404) return null;
  if (q.isError) return <ApiErrorView error={q.error} />;
  const d = q.data;
  if (!d) return null;
  const reasonOk = reason.trim().length >= 10;
  return (
    <section aria-label="Photographs" className="space-y-3 rounded-xl border border-border bg-surface p-3 sm:p-4">
      <h3 className="text-sm font-semibold text-ink">Photographs</h3>
      {d.items.length === 0 ? (
        <p className="text-ink-muted">{d.keeping_days > 0 ? "No photographs are held for this case. They are kept only for checks made after keeping was turned on." : "Photographs of identity checks are not kept."}</p>
      ) : (
        <>
          <p className="text-xs text-ink-muted">Kept encrypted for a limited time. Say why you are opening one: the reason, who you are and the time are recorded.</p>
          <TextField label="Why are you opening a photograph?" value={reason} onChange={setReason} description="At least 10 characters." />
          <ul className="space-y-2">
            {d.items.map((p) => (
              <li key={p.media_id} className="flex flex-wrap items-center gap-2 rounded-xl border border-border p-3">
                <span className="w-full sm:w-48">{KIND[p.kind] ?? p.kind}</span>
                <Badge tone={p.available ? "ok" : "neutral"}>{p.available ? "Kept" : "Expired"}</Badge>
                <span className="text-xs text-ink-muted">
                  kept until <DateTime value={p.expires_at} />
                </span>
                <Button size="xs" variant="secondary" aria-label={`View ${KIND[p.kind] ?? p.kind}`} isDisabled={!p.available || !reasonOk || open.isPending} onPress={() => open.mutate(p)}>
                  View
                </Button>
              </li>
            ))}
          </ul>
        </>
      )}
      {open.error ? <ApiErrorView error={open.error} title="The photograph was not opened" onRetry={() => open.reset()} /> : null}
      {shown ? (
        <Banner tone="warn" title={KIND[shown.kind] ?? shown.kind}>
          <img src={`data:${shown.content_type};base64,${shown.image_base64}`} alt={KIND[shown.kind] ?? shown.kind} className="max-h-72 rounded border" />
          <div className="mt-2">
            <Button size="xs" variant="secondary" onPress={() => setShown(null)}>
              Hide
            </Button>
          </div>
        </Banner>
      ) : null}
      {d.opened.length ? (
        <div className="space-y-1">
          <p className="text-xs font-medium text-ink">Every time a photograph was opened</p>
          <ul className="space-y-0.5 text-xs text-ink-muted">
            {d.opened.map((a) => (
              <li key={a.access_id}>
                <DateTime value={a.opened_at} /> · {KIND[a.kind] ?? a.kind} · {a.reason}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
