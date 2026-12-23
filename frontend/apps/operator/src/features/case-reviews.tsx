"use client";

import { ApiError, type KybReviewCase, type KybReviewItem } from "@zoiko/api-client";
import { Banner, Button, Card, DataTable, EmptyState, PageHeader, Select, TextField, type Column } from "@zoiko/ui";
import { useState } from "react";

import { ApiErrorView, QueryView, useCellMutation, useCellQuery } from "@/lib/op";

export type CaseKind = "SCREENING" | "KYB";

export const KIND_LABEL: Record<CaseKind, string> = { SCREENING: "Company screening", KYB: "Company verification (KYB)" };

export const SCREENING_OUTCOMES = ["VERIFIED", "REJECTED", "REVIEW_REQUIRED"] as const;
export const KYB_OUTCOMES = ["VERIFIED", "REJECTED", "NEEDS_REVIEW"] as const;
export type Outcome = (typeof SCREENING_OUTCOMES)[number] | (typeof KYB_OUTCOMES)[number];

export const OUTCOME_LABEL: Record<Outcome, string> = {
  VERIFIED: "Verified",
  REJECTED: "Rejected",
  REVIEW_REQUIRED: "Keep for review",
  NEEDS_REVIEW: "Keep for review",
};

export const OUTCOME_HELP: Record<Outcome, string> = {
  VERIFIED: "You looked and the evidence supports it. This is your ruling, with your reason on record.",
  REJECTED: "You looked and it does not hold up. The applicant can appeal and a person looks again.",
  REVIEW_REQUIRED: "You cannot decide yet. It stays with a person.",
  NEEDS_REVIEW: "You cannot decide yet. It stays with a person.",
};

/** Where a company case stands after a ruling, in words. A case no authoritative source backs needs two independent reviewers: the first approval is only a first finding. */
export const POSITION_TEXT: Record<string, string> = {
  AWAITING_SECOND_REVIEWER: "Your approval is recorded as the first finding. The case stays in review until a different reviewer gives the second opinion.",
  ESCALATED_TO_COMPLIANCE: "The two reviewers disagree. The case is escalated to Compliance, and nobody's last word settles it.",
  APPROVED_BY_TWO_REVIEWERS: "Two independent reviewers approved the case.",
  DECIDED_BY_COMPLIANCE: "Compliance decided the escalated case.",
  DECIDED: "The case is decided.",
  IN_REVIEW: "The case stays in review.",
};

export function positionText(position: string | undefined): string | null {
  return position ? (POSITION_TEXT[position] ?? null) : null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isCaseId(value: string): boolean {
  return UUID.test(value.trim());
}

/** A ruling needs a reason of at least ten characters, as the cell requires. Only a ruling that verifies can confirm the delegated mandate. */
export function rulingReady(rationale: string): boolean {
  return rationale.trim().length >= 10;
}

export function mandateAllowed(kind: CaseKind, outcome: Outcome): boolean {
  return kind === "SCREENING" && outcome === "VERIFIED";
}

const ERROR_HELP: Record<string, string> = {
  CASE_NOT_FOUND: "No case with this id.",
  PROTECTED_ACTION_DENIED: "Your role does not include reviewing this kind of case.",
  KYB_CASE_NOT_FOUND: "No company verification case with this id.",
  REVIEWER_NOT_INDEPENDENT: "You already gave an opinion on this case. A different reviewer gives the second one.",
  ESCALATION_NEEDS_COMPLIANCE: "The reviewers disagreed, so only someone authorised for escalations can decide this case.",
  REVIEWER_IS_REQUESTER: "You asked for this check, so someone else decides it.",
};

export function errorText(error: unknown): string {
  if (error instanceof ApiError) return ERROR_HELP[String(error.code).toUpperCase()] ?? `${error.code}: ${error.message}`;
  return "Something went wrong. Nothing was saved.";
}

function CaseError({ error }: { error: unknown }) {
  if (error instanceof ApiError && error.status === 403 && !error.isStepUpRequired && !error.isApprovalRequired) {
    return <EmptyState title="Withheld for your role">Your role does not include reviewing this case. Nothing was changed.</EmptyState>;
  }
  if (error instanceof ApiError && error.status !== 0) {
    return (
      <Banner tone="danger" title="Not done" live="assertive">
        {errorText(error)}
      </Banner>
    );
  }
  return <ApiErrorView error={error} />;
}

function RulingForm({ kind, caseId, onDone }: { kind: CaseKind; caseId: string; onDone: () => void }) {
  const outcomes = kind === "SCREENING" ? SCREENING_OUTCOMES : KYB_OUTCOMES;
  const [outcome, setOutcome] = useState<Outcome>("REJECTED");
  const [rationale, setRationale] = useState("");
  const [mandate, setMandate] = useState(false);
  const rule = useCellMutation(
    (api) =>
      kind === "SCREENING"
        ? api.caseReviews.screeningRuling(caseId, { outcome: outcome as "VERIFIED" | "REJECTED" | "REVIEW_REQUIRED", rationale: rationale.trim(), confirm_mandate: mandate && mandateAllowed(kind, outcome) })
        : api.caseReviews.kybRuling(caseId, { outcome: outcome as "VERIFIED" | "REJECTED" | "NEEDS_REVIEW", rationale: rationale.trim() }),
    { invalidate: [["operator", "case-reviews"]], success: (r) => positionText(r.position) ?? "Ruling recorded", onSuccess: () => { setRationale(""); setMandate(false); onDone(); } },
  );
  return (
    <form
      aria-label="Ruling"
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        rule.mutate(undefined);
      }}
    >
      <Select
        label="Your ruling"
        value={outcome}
        onChange={(v) => setOutcome((outcomes as readonly string[]).includes(v) ? (v as Outcome) : "REJECTED")}
        options={outcomes.map((o) => ({ id: o, label: OUTCOME_LABEL[o], description: OUTCOME_HELP[o] }))}
      />
      <TextField label="Reason" description="At least 10 characters. It goes on the record." value={rationale} onChange={setRationale} isRequired multiline rows={3} />
      {mandateAllowed(kind, outcome) ? (
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" checked={mandate} onChange={(e) => setMandate(e.target.checked)} className="mt-1" />
          <span>I read the delegated mandate and confirm the person may act for the company (only if this case rests on one).</span>
        </label>
      ) : null}
      {rule.error ? <CaseError error={rule.error} /> : null}
      <Button type="submit" pending={rule.isPending} isDisabled={!rulingReady(rationale)}>
        Record ruling
      </Button>
    </form>
  );
}

/** The company claim as the reviewer reads it: who it is about, where it stands and why. */
function KybCaseSummary({ caseId }: { caseId: string }) {
  const detail = useCellQuery(["operator", "case-reviews", "kyb", caseId], (api) => api.caseReviews.kybCase(caseId));
  if (detail.isError) return <CaseError error={detail.error} />;
  return (
    <QueryView query={detail}>
      {(c: KybReviewCase) => (
        <Card title={c.legal_name} description={`${c.jurisdiction} · ${c.registration_number}`}>
          <dl className="grid gap-2 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-ink-muted">Where it stands</dt>
              <dd className="font-medium">{c.status === "VERIFIED" && c.reasons.includes("LEI_REFERENCE_ONLY") ? "FOUND AS AN LEI RECORD ONLY" : c.status}</dd>
              {c.status === "VERIFIED" && c.reasons.includes("LEI_REFERENCE_ONLY") ? (
                <dd className="mt-1 text-xs text-ink-muted">
                  No register confirmed this company, so the applicant still sees &quot;Pending&quot;. It completes when a certificate that matches the claim is read, or when you rule Verified here.
                </dd>
              ) : null}
            </div>
            <div>
              <dt className="text-ink-muted">Sent for review</dt>
              <dd className="font-medium">{c.submitted_at ? new Date(c.submitted_at).toLocaleString() : "Not sent yet"}</dd>
            </div>
            <div className="sm:col-span-2">
              <dt className="text-ink-muted">What the platform found</dt>
              <dd className="font-mono text-xs">{c.reasons.length ? c.reasons.join(", ") : "Nothing recorded"}</dd>
            </div>
          </dl>
        </Card>
      )}
    </QueryView>
  );
}

/** Company claims people have sent for review, oldest first. Opening one fills in its id. */
function KybQueue({ onOpen }: { onOpen: (id: string) => void }) {
  const queue = useCellQuery(["operator", "case-reviews", "kyb-queue"], (api) => api.caseReviews.kybQueue());
  if (queue.isError) return <CaseError error={queue.error} />;
  const columns: Column<KybReviewItem>[] = [
    { key: "company", header: "Company", pinned: true, render: (r) => `${r.jurisdiction} · ${r.registration_number}` },
    { key: "status", header: "Where it stands", render: (r) => r.status },
    { key: "sent", header: "Sent for review", render: (r) => (r.submitted_at ? new Date(r.submitted_at).toLocaleString() : "—") },
  ];
  return (
    <QueryView query={queue}>
      {(q) =>
        q.items.length === 0 ? (
          <EmptyState title="Nothing waiting">No company claim has been sent for review.</EmptyState>
        ) : (
          <Card title="Waiting for review" padded={false}>
            <DataTable<KybReviewItem> caption="Company claims waiting for review" columns={columns} rows={q.items} rowKey={(r) => r.case_id} onRowAction={(r) => onOpen(r.case_id)} />
          </Card>
        )
      }
    </QueryView>
  );
}

export function CaseReviewsPage() {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <>
      <PageHeader
        title="Company reviews"
        description="Companies whose check needs a person. Pick one from the list, read what the platform found, and record your ruling. A match, an upload or a payment never makes a company verified: you decide."
        breadcrumbs={[{ label: "Company reviews" }]}
      />
      <div className="space-y-6">
        {open ? (
          <div className="space-y-4">
            <Button variant="secondary" onPress={() => setOpen(null)}>
              Back to the list
            </Button>
            <Banner tone="info" title="Company verification case">
              Read the case, then record your ruling here. A document proves nothing by itself: you decide what it is worth.
            </Banner>
            <KybCaseSummary caseId={open} />
            <Card title="Your ruling">
              <RulingForm kind="KYB" caseId={open} onDone={() => setOpen(null)} />
            </Card>
          </div>
        ) : (
          <KybQueue onOpen={setOpen} />
        )}
      </div>
    </>
  );
}
