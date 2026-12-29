"use client";

import type { IdvReviewCase, IdvReviewQueueItem } from "@zoiko/api-client";
import { Badge, Banner, Button, Card, DateTime, EmptyState, Select } from "@zoiko/ui";
import { ScanFace } from "lucide-react";
import { useState } from "react";

import { ApiErrorView, QueryView, useCellMutation, useCellQuery } from "@/lib/op";

const KEY = ["identity", "reviews"] as const;

/** No reason is typed: each opening is still recorded under the operator's name, with this fixed reason. */
const OPEN_REASON = "Identity check sent for review by the person";

const REJECT_TEXT: Record<string, string> = {
  DOCUMENT_MANIPULATION_SUSPECTED: "The document looks changed or fake",
  DOCUMENT_EXPIRED: "The document is out of date",
  NOT_A_SUPPORTED_DOCUMENT: "This is not a document we accept",
  DETAILS_INCONSISTENT: "The face and the document do not agree",
};

function Photo({ caseId, kind, info }: { caseId: string; kind: "document" | "document_back" | "selfie"; info: IdvReviewCase["photos"]["document"] }) {
  const [src, setSrc] = useState<string | null>(null);
  const open = useCellMutation<void, string>(
    async (api) => {
      const grant = await api.regulatory.idvReviewPhotoAccess(caseId, kind, OPEN_REASON);
      const got = await api.regulatory.idvReviewPhoto(caseId, grant.grant_id);
      return `data:${got.content_type};base64,${got.image_base64}`;
    },
    { onSuccess: (url) => setSrc(url) },
  );
  const label = kind === "document" ? "The ID document" : kind === "document_back" ? "Back of the ID document" : "The selfie";
  return (
    <section aria-label={label} className="space-y-2 rounded-lg border border-border p-3">
      <p className="font-medium">{label}</p>
      {!info.has_photo ? (
        <p className="text-sm text-ink-muted">No photograph is held.</p>
      ) : info.expired ? (
        <p className="text-sm text-ink-muted">The 7 days have passed; this photograph is no longer opened.</p>
      ) : src ? (
        <img src={src} alt={label} className="max-h-96 w-full rounded-md object-contain" />
      ) : (
        <>
          <Button size="sm" variant="secondary" pending={open.isPending} onPress={() => open.mutate(undefined)}>
            Show photograph
          </Button>
          {open.error ? <ApiErrorView error={open.error} title="The photograph could not be opened" onRetry={() => open.reset()} /> : null}
        </>
      )}
    </section>
  );
}

function Decide({ d }: { d: IdvReviewCase }) {
  const [code, setCode] = useState(d.reject_codes[0] ?? "");
  const opts = { invalidate: [KEY as never] };
  const approve = useCellMutation<void, unknown>((api) => api.regulatory.idvReviewApprove(d.case_id), { ...opts, success: "Approved. The person is verified." });
  const reject = useCellMutation<void, unknown>((api) => api.regulatory.idvReviewReject(d.case_id, code), { ...opts, success: "Rejected." });
  const error = approve.error ?? reject.error;
  if (d.review.status !== "OPEN") {
    return (
      <Banner tone={d.review.status === "APPROVED" ? "ok" : "warn"} title={d.review.status === "APPROVED" ? "Approved" : "Rejected"}>
        {d.review.decided_at ? <DateTime value={d.review.decided_at} /> : null} {d.review.decision_code ? REJECT_TEXT[d.review.decision_code] ?? d.review.decision_code : null}
      </Banner>
    );
  }
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-3">
        <Button pending={approve.isPending} onPress={() => approve.mutate(undefined)}>
          Approve: this is the same person
        </Button>
        <Select label="Reject because" value={code} onChange={setCode} options={d.reject_codes.map((c) => ({ id: c, label: REJECT_TEXT[c] ?? c }))} />
        <Button variant="secondary" isDisabled={!code} pending={reject.isPending} onPress={() => reject.mutate(undefined)}>
          Reject
        </Button>
      </div>
      {error ? <ApiErrorView error={error} title="That was not recorded" onRetry={() => (approve.reset(), reject.reset())} /> : null}
    </div>
  );
}

function CasePanel({ id, onClose }: { id: string; onClose: () => void }) {
  const q = useCellQuery([...KEY, id], (api) => api.regulatory.idvReviewCase(id));
  return (
    <Card title="Identity review" description="Look at the two photographs from the person's last try and decide. One operator decides; the decision is final and logged.">
      <QueryView query={q}>
        {(d) => (
          <div className="space-y-4">
            <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
              <Row k="Case" v={<span className="font-mono text-xs">{d.case_id}</span>} />
              <Row k="Country" v={d.market} />
              <Row k="Tries used" v={String(d.attempts.CAPTURE ?? 0)} />
              <Row k="Face check" v={d.face === "NON_MATCH" ? "did not match" : d.face.replaceAll("_", " ").toLowerCase()} />
              <Row k="Sent for review" v={<DateTime value={d.review.requested_at} />} />
              <Row k="Photographs kept until" v={<DateTime value={d.review.photos_kept_until} />} />
            </dl>
            <div className="grid gap-3 md:grid-cols-2">
              <Photo caseId={d.case_id} kind="document" info={d.photos.document} />
              {d.photos.document_back?.has_photo ? <Photo caseId={d.case_id} kind="document_back" info={d.photos.document_back} /> : null}
              <Photo caseId={d.case_id} kind="selfie" info={d.photos.selfie} />
            </div>
            <Decide d={d} />
            <Button variant="secondary" size="sm" onPress={onClose}>
              Back to the list
            </Button>
          </div>
        )}
      </QueryView>
    </Card>
  );
}

function Row({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-3 border-b border-border py-1">
      <dt className="text-ink-muted">{k}</dt>
      <dd className="font-medium text-ink">{v}</dd>
    </div>
  );
}

/** Identity checks a person sent for review after every photo try failed (CR-190). The queue shows ids and times only; each time a photograph is opened it is recorded. */
export function IdentityReviewsView() {
  const [status, setStatus] = useState<"OPEN" | "APPROVED" | "REJECTED">("OPEN");
  const [open, setOpen] = useState<string | null>(null);
  const list = useCellQuery([...KEY, "queue", status], (api) => api.regulatory.idvReviewQueue(status));
  if (open) return <CasePanel id={open} onClose={() => setOpen(null)} />;
  return (
    <Card title="Identity reviews" description="People whose identity check failed on every try and who asked for a person to look. Their last two photographs are kept for 7 days.">
      <div className="mb-3 max-w-xs">
        <Select
          label="Show"
          value={status}
          onChange={(v) => setStatus(v as typeof status)}
          options={[
            { id: "OPEN", label: "Waiting for a decision" },
            { id: "APPROVED", label: "Approved" },
            { id: "REJECTED", label: "Rejected" },
          ]}
        />
      </div>
      <QueryView query={list}>
        {(data) =>
          data.items.length === 0 ? (
            <EmptyState title="Nothing here" icon={ScanFace} compact>
              No identity check is {status === "OPEN" ? "waiting for a review" : status.toLowerCase()}.
            </EmptyState>
          ) : (
            <ul className="space-y-2">
              {data.items.map((i: IdvReviewQueueItem) => (
                <li key={i.case_id} className="flex flex-wrap items-center gap-3 rounded-lg border border-border p-3 text-sm">
                  <span className="font-mono text-xs">{i.case_id}</span>
                  <span className="text-ink-muted">
                    asked <DateTime value={i.requested_at} />
                  </span>
                  <Badge tone={i.status === "OPEN" ? "info" : i.status === "APPROVED" ? "ok" : "warn"}>{i.status.toLowerCase()}</Badge>
                  <Button size="sm" className="ml-auto" onPress={() => setOpen(i.case_id)}>
                    Open
                  </Button>
                </li>
              ))}
            </ul>
          )
        }
      </QueryView>
    </Card>
  );
}
