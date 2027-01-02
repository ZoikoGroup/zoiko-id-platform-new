"use client";

import type { AppApproval, AppApprovalEvidence, AppApprovalStatus } from "@zoiko/api-client";
import { Banner, Button, Checkbox, Dialog, TextField } from "@zoiko/ui";
import { useState } from "react";

import { ApiErrorView, QueryView, useCellMutation, useCellQuery } from "@/lib/cell";
import { CLIENTS_KEY } from "@/features/onboarding/oauth-clients";

export const APPROVAL_LABEL: Record<AppApprovalStatus, string> = {
  NOT_SUBMITTED: "Not submitted",
  SUBMITTED: "Waiting for review",
  APPROVED: "Approved",
  REJECTED: "Rejected",
};

export type EvidenceForm = {
  contractReference: string;
  contractDate: string;
  privacyUrl: string;
  dpaSigned: boolean;
  dpaReference: string;
  incidentEmail: string;
  incidentPhone: string;
  securityEmail: string;
  domainReference: string;
};

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export function formFrom(e: AppApprovalEvidence | null): EvidenceForm {
  return {
    contractReference: e?.contract_reference ?? "",
    contractDate: e?.contract_signed_date ?? "",
    privacyUrl: e?.privacy_notice_url ?? "",
    dpaSigned: e?.dpa_signed ?? false,
    dpaReference: e?.dpa_reference ?? "",
    incidentEmail: e?.incident_contact_email ?? "",
    incidentPhone: e?.incident_contact_phone ?? "",
    securityEmail: e?.security_contact_email ?? "",
    domainReference: e?.domain_proof.reference ?? "",
  };
}

/** What is still wrong, by field; empty when the form can be sent. The cell checks the same again. */
export function formErrors(f: EvidenceForm, today: string): Partial<Record<keyof EvidenceForm, string>> {
  const errors: Partial<Record<keyof EvidenceForm, string>> = {};
  if (f.contractReference.trim().length < 3) errors.contractReference = "At least 3 characters.";
  if (!f.contractDate || f.contractDate > today) errors.contractDate = "A date that is not in the future.";
  if (!/^https:\/\/\S+$/.test(f.privacyUrl.trim())) errors.privacyUrl = "An https address.";
  if (f.dpaSigned && f.dpaReference.trim().length < 3) errors.dpaReference = "A signed agreement needs its reference.";
  if (!EMAIL.test(f.incidentEmail.trim())) errors.incidentEmail = "An email address.";
  if (!/^\+[1-9][0-9]{6,14}$/.test(f.incidentPhone.trim())) errors.incidentPhone = "With the country code, digits only, like +44…";
  if (!EMAIL.test(f.securityEmail.trim())) errors.securityEmail = "An email address.";
  if (f.domainReference.trim().length < 3) errors.domainReference = "At least 3 characters.";
  return errors;
}

export function toEvidence(f: EvidenceForm): AppApprovalEvidence {
  return {
    contract_reference: f.contractReference.trim(),
    contract_signed_date: f.contractDate,
    privacy_notice_url: f.privacyUrl.trim(),
    dpa_signed: f.dpaSigned,
    dpa_reference: f.dpaSigned ? f.dpaReference.trim() : null,
    incident_contact_email: f.incidentEmail.trim(),
    incident_contact_phone: f.incidentPhone.trim(),
    security_contact_email: f.securityEmail.trim(),
    domain_proof: { method: "MANUAL", reference: f.domainReference.trim() },
  };
}

function Form({ approval }: { approval: AppApproval }) {
  const [form, setForm] = useState(() => formFrom(approval.evidence));
  const [tried, setTried] = useState(false);
  const submit = useCellMutation((api, body: AppApprovalEvidence) => api.integration.submitOauthClientApproval(approval.client_id, body), {
    invalidate: [CLIENTS_KEY, ["integration", "approval", approval.client_id]],
    success: "Sent for review",
  });
  const errors = formErrors(form, new Date().toISOString().slice(0, 10));
  const shown = tried ? errors : {};
  const set = (key: keyof EvidenceForm) => (value: string) => setForm((f) => ({ ...f, [key]: value }));
  const field = (key: Exclude<keyof EvidenceForm, "dpaSigned">, label: string, type: "text" | "date" | "email" | "url" = "text", description?: string) => (
    <TextField label={label} type={type} isRequired value={form[key]} onChange={set(key)} errorMessage={shown[key]} description={description} />
  );
  return (
    <form
      aria-label="Production approval"
      noValidate
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        setTried(true);
        if (Object.keys(errors).length === 0) submit.mutate(toEvidence(form));
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        {field("contractReference", "Contract reference")}
        {field("contractDate", "Contract signed on", "date")}
        <div className="sm:col-span-2">{field("privacyUrl", "Privacy notice address", "url")}</div>
        {field("incidentEmail", "Incident contact email", "email")}
        {field("incidentPhone", "Incident contact phone")}
        {field("securityEmail", "Security contact email", "email")}
        {field("domainReference", "Domain proof reference", "text", "Zoiko checks the domain by hand and records this reference.")}
      </div>
      <Checkbox isSelected={form.dpaSigned} onChange={(v) => setForm((f) => ({ ...f, dpaSigned: v }))}>
        We have signed a data processing agreement
      </Checkbox>
      {form.dpaSigned ? field("dpaReference", "Agreement reference") : null}
      {submit.error ? <ApiErrorView error={submit.error} title="Nothing was sent" /> : null}
      <Button type="submit" pending={submit.isPending}>
        Send for review
      </Button>
    </form>
  );
}

/** One app's production approval: where it stands, why it was refused or suspended, and the form to send it. */
export function ApprovalDialog({ clientId, onClose }: { clientId: string; onClose: () => void }) {
  const query = useCellQuery(["integration", "approval", clientId], (api) => api.integration.oauthClientApproval(clientId));
  return (
    <Dialog isOpen onOpenChange={(o) => !o && onClose()} title="Production approval" description={clientId} size="lg" footer={<Button variant="secondary" onPress={onClose}>Close</Button>}>
      <QueryView query={query}>
        {(a: AppApproval) => (
          <div className="space-y-4">
            <p className="text-sm text-ink">
              <span className="text-ink-muted">Where it stands: </span>
              <strong>{APPROVAL_LABEL[a.approval_status]}</strong>
              {a.submitted_at ? <span className="text-ink-muted"> · sent {new Date(a.submitted_at).toLocaleString()}</span> : null}
            </p>
            {a.suspension ? (
              <Banner tone="danger" title="Zoiko has suspended this app">
                {a.suspension.reason}
              </Banner>
            ) : null}
            {a.approval_status === "REJECTED" && a.review.reason ? (
              <Banner tone="warn" title="Why it was rejected">
                {a.review.reason}
              </Banner>
            ) : null}
            {a.application_status !== "RETIRED" && (a.approval_status === "NOT_SUBMITTED" || a.approval_status === "REJECTED") ? <Form approval={a} /> : null}
          </div>
        )}
      </QueryView>
    </Dialog>
  );
}
