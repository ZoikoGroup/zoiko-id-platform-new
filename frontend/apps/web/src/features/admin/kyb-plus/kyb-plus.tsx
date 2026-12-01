"use client";

import type { KybPlus as KP } from "@zoiko/api-client";
import { Badge, Banner, Button, Card, Code, PageHeader, TextField } from "@zoiko/ui";
import { useState } from "react";

import { QueryView, useCellMutation, useCellQuery } from "@/lib/cell";

import { CLAIM_LABEL, CLAIM_STATES, CONTROL_TYPES, DOC_KINDS, ISSUER_CLASSES, list, nonce, OWNER_KINDS, verdict, words } from "./logic";

const FIELD = "mt-1 block w-full rounded border border-border px-2 py-1";

function Section({ title, children, hint }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <Card>
      <h2 className="text-base font-semibold text-ink">{title}</h2>
      {hint ? <p className="mb-3 mt-1 text-sm text-ink-muted">{hint}</p> : null}
      {children}
    </Card>
  );
}

function Select({ label, value, options, onChange }: { label: string; value: string; options: string[]; onChange: (v: string) => void }) {
  return (
    <label className="text-sm">
      {label}
      <select className={FIELD} value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map((o) => (
          <option key={o} value={o}>{words(o)}</option>
        ))}
      </select>
    </label>
  );
}

/** ZID-CP-WF06: a verified company is not a verified signer. Each claim is shown on its own; authority rests on documents and mandates. */
export function KybPlus() {
  const current = useCellQuery(["kyb-plus", "case"], (api) => api.kyb.currentCase());
  return (
    <div className="space-y-5">
      <PageHeader title="Company authority (KYB+)" description="Legal existence, ownership, people and authority are decided separately. A verified company does not make anyone an authorized signer." />
      <QueryView query={current}>
        {(c) => (
          <>
            <p className="text-sm text-ink-muted">
              Case <Code>{c.case_id.slice(0, 8)}</Code> · {c.jurisdiction}
              {c.legal_form ? ` · ${c.legal_form}` : ""} · {words(c.status)}
            </p>
            <ClaimsSection caseId={c.case_id} />
            <LeadsSection caseId={c.case_id} />
            <DocumentsSection caseId={c.case_id} />
            <CredentialsSection />
          </>
        )}
      </QueryView>
    </div>
  );
}

function ClaimsSection({ caseId }: { caseId: string }) {
  const q = useCellQuery(["kyb-plus", "claims", caseId], (api) => api.kyb.claims(caseId));
  const [claim, setClaim] = useState<KP.ClaimFamily>("LEGAL_EXISTENCE");
  const [f, setF] = useState({ state: CLAIM_STATES.LEGAL_EXISTENCE[0] ?? "", reasons: "", rationale: "", evidence: "", policy: "" });
  const inv = { invalidate: [["kyb-plus", "claims", caseId]] };
  const propose = useCellMutation((api, b: KP.ClaimProposalIn) => api.kyb.proposeClaim(caseId, claim, b), { ...inv, success: "Proposed for a second person to check" });
  const finalize = useCellMutation((api, id: string) => api.kyb.finalizeClaim(id), { ...inv, success: "Finalized" });
  const ret = useCellMutation((api, id: string) => api.kyb.returnClaim(id), { ...inv, success: "Returned to the maker" });
  const ok = list(f.reasons).length > 0 && list(f.evidence).length > 0 && f.rationale.trim().length >= 20 && f.policy.trim().length > 0;
  return (
    <Section title="Claims" hint="Each claim is proposed by one person and finalized by another. A proposal is not a result; only a finalized claim is sent to partners.">
      <QueryView query={q}>
        {(d) => (
          <table className="w-full text-sm">
            <caption className="sr-only">Claim states</caption>
            <thead><tr className="text-left text-ink-muted"><th scope="col">Claim</th><th scope="col">State</th><th scope="col">Waiting for a checker</th></tr></thead>
            <tbody>
              {(Object.keys(CLAIM_LABEL) as KP.ClaimFamily[]).map((k) => (
                <tr key={k} className="border-t border-border align-top">
                  <th scope="row" className="py-1.5 text-left font-normal">{CLAIM_LABEL[k]}</th>
                  <td><Badge tone={d.claims[k].state === "NOT_DECIDED" ? "neutral" : "info"} size="xs">{words(d.claims[k].state)}</Badge> v{d.claims[k].version}</td>
                  <td className="space-y-1">
                    {d.claims[k].pending.map((p) => (
                      <div key={p.decision_id} className="flex flex-wrap items-center gap-2">
                        {words(p.state)} · {p.reason_codes.join(", ")}
                        <Button size="sm" onPress={() => finalize.mutate(p.decision_id)}>Finalize</Button>
                        <Button size="sm" variant="secondary" onPress={() => ret.mutate(p.decision_id)}>Return</Button>
                      </div>
                    ))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </QueryView>
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <Select label="Claim" value={claim} options={Object.keys(CLAIM_LABEL)} onChange={(v) => { setClaim(v as KP.ClaimFamily); setF({ ...f, state: CLAIM_STATES[v as KP.ClaimFamily][0] ?? "" }); }} />
        <Select label="Proposed state" value={f.state} options={CLAIM_STATES[claim]} onChange={(v) => setF({ ...f, state: v })} />
        <TextField label="Reason codes" value={f.reasons} onChange={(v) => setF({ ...f, reasons: v })} description="Comma-separated, e.g. REGISTRY_EXACT_MATCH" />
        <TextField label="Evidence references" value={f.evidence} onChange={(v) => setF({ ...f, evidence: v })} description="Evidence or document ids, comma-separated" />
        <TextField label="Market policy version" value={f.policy} onChange={(v) => setF({ ...f, policy: v })} />
        <TextField label="Rationale" value={f.rationale} onChange={(v) => setF({ ...f, rationale: v })} description="At least 20 characters" />
      </div>
      <div className="mt-3">
        <Button isDisabled={!ok || !q.data} onPress={() => propose.mutate({ state: f.state, reason_codes: list(f.reasons), rationale: f.rationale, evidence_refs: list(f.evidence),
          policy_version: f.policy.trim(), expected_version: q.data?.claims[claim].version ?? 0 })}>Propose</Button>
      </div>
    </Section>
  );
}

function LeadsSection({ caseId }: { caseId: string }) {
  const q = useCellQuery(["kyb-plus", "leads", caseId], (api) => api.kyb.leads(caseId));
  const [f, setF] = useState({ target: "", owner: "", ownerKind: "PERSON", owned: "", percent: "", control: false, controlType: "APPOINTMENT",
    ref: "", issuer: "", retrieved: "", license: "", origin: "ANALYST" as "ANALYST" | "AI_ASSISTANT", model: "" });
  const [reason, setReason] = useState("");
  const inv = { invalidate: [["kyb-plus", "leads", caseId]] };
  const add = useCellMutation((api, b: KP.LeadIn) => api.kyb.proposeLead(caseId, b), { ...inv, success: "Lead recorded (quarantined)" });
  const accept = useCellMutation((api, id: string) => api.kyb.acceptLead(id, reason), { ...inv, success: "Lead accepted into the ownership graph" });
  const reject = useCellMutation((api, id: string) => api.kyb.rejectLead(id, reason), { ...inv, success: "Lead rejected" });
  const cited = f.ref && f.issuer && f.retrieved && f.license;
  return (
    <Section title="Beneficial-owner research leads" hint="A lead is a suggestion with its sources, never evidence. It stays quarantined until someone other than its author accepts it; a lead with no citation can never be accepted.">
      <QueryView query={q}>
        {(d) => (
          <ul className="space-y-2 text-sm">
            {d.items.map((l) => (
              <li key={l.lead_id} className="border-t border-border pt-2">
                <Badge tone={l.status === "ACCEPTED" ? "ok" : l.status === "QUARANTINED" ? "info" : "neutral"} size="xs">{words(l.status)}</Badge>{" "}
                {String(l.proposal.owner)} → {String(l.proposal.owned)} {l.proposal.percent ? `${String(l.proposal.percent)}%` : words(String(l.proposal.control_type ?? ""))}
                {" · "}{l.citations.length} citation(s) · {words(l.origin)}
                {l.status === "QUARANTINED" ? (
                  <span className="ms-2 inline-flex gap-2">
                    <Button size="sm" isDisabled={reason.trim().length < 10} onPress={() => accept.mutate(l.lead_id)}>Accept</Button>
                    <Button size="sm" variant="secondary" isDisabled={reason.trim().length < 10} onPress={() => reject.mutate(l.lead_id)}>Reject</Button>
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </QueryView>
      <TextField label="Decision reason" value={reason} onChange={setReason} description="At least 10 characters; needed to accept or reject" />
      <div className="mt-4 grid gap-3 sm:grid-cols-3">
        <TextField label="Graph target" value={f.target} onChange={(v) => setF({ ...f, target: v })} />
        <TextField label="Owner id" value={f.owner} onChange={(v) => setF({ ...f, owner: v })} />
        <Select label="Owner kind" value={f.ownerKind} options={OWNER_KINDS} onChange={(v) => setF({ ...f, ownerKind: v })} />
        <TextField label="Owned entity id" value={f.owned} onChange={(v) => setF({ ...f, owned: v })} />
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.control} onChange={(e) => setF({ ...f, control: e.target.checked })} /> Control by other means</label>
        {f.control ? <Select label="Control type" value={f.controlType} options={CONTROL_TYPES} onChange={(v) => setF({ ...f, controlType: v })} />
          : <TextField label="Percent" value={f.percent} onChange={(v) => setF({ ...f, percent: v })} description="e.g. 42.5" />}
        <TextField label="Source record" value={f.ref} onChange={(v) => setF({ ...f, ref: v })} />
        <TextField label="Source issuer" value={f.issuer} onChange={(v) => setF({ ...f, issuer: v })} />
        <TextField label="Retrieved at" type="datetime-local" value={f.retrieved} onChange={(v) => setF({ ...f, retrieved: v })} />
        <TextField label="Licence" value={f.license} onChange={(v) => setF({ ...f, license: v })} />
        <Select label="Origin" value={f.origin} options={["ANALYST", "AI_ASSISTANT"]} onChange={(v) => setF({ ...f, origin: v as "ANALYST" | "AI_ASSISTANT" })} />
        {f.origin === "AI_ASSISTANT" ? <TextField label="Model version" value={f.model} onChange={(v) => setF({ ...f, model: v })} /> : null}
      </div>
      <div className="mt-3">
        <Button isDisabled={!f.target || !f.owner || !f.owned || (!f.control && !f.percent)} onPress={() => add.mutate({
          target: f.target, origin: f.origin, model_version: f.model || undefined,
          proposal: { owner: f.owner, owned: f.owned, owner_kind: f.ownerKind, ...(f.control ? { control: true, control_type: f.controlType } : { percent: f.percent }) },
          citations: cited ? [{ source_ref: f.ref, issuer: f.issuer, retrieved_at: new Date(f.retrieved).toISOString(), license: f.license }] : [],
        })}>Record lead</Button>
        {!cited ? <span className="ms-2 text-xs text-ink-muted">Without a citation the lead is recorded as unsupported.</span> : null}
      </div>
    </Section>
  );
}

function DocumentsSection({ caseId }: { caseId: string }) {
  const q = useCellQuery(["kyb-plus", "docs", caseId], (api) => api.kyb.authorityDocuments(caseId));
  const [f, setF] = useState({ kind: "BOARD_RESOLUTION", issuer: "DOCUMENT_REVIEWED", ref: "", persons: "", powers: "", signers: "1", from: "", until: "" });
  const [why, setWhy] = useState("");
  const inv = { invalidate: [["kyb-plus", "docs", caseId]] };
  const add = useCellMutation((api, b: KP.AuthorityDocumentIn) => api.kyb.recordAuthorityDocument(caseId, b), { ...inv, success: "Recorded; a second person verifies it" });
  const verify = useCellMutation((api, id: string) => api.kyb.verifyAuthorityDocument(id), { ...inv, success: "Verified" });
  const withdraw = useCellMutation((api, id: string) => api.kyb.withdrawAuthorityDocument(id, why), { ...inv, success: "Withdrawn; mandates resting on it were revoked" });
  return (
    <Section title="Authority documents" hint="The source a representative's authority rests on. A mandate citing it can only name its persons and acts, ends when it ends, and falls when it is withdrawn.">
      <QueryView query={q}>
        {(d) => (
          <ul className="space-y-2 text-sm">
            {d.items.map((x) => (
              <li key={x.document_id} className="border-t border-border pt-2">
                <Badge tone={x.state === "ACTIVE" ? "ok" : "neutral"} size="xs">{words(x.state)}</Badge> {words(x.kind)} · {words(x.issuer_class)} · {x.powers.map(words).join(", ")}
                {" · "}{x.signers_required} signer(s) · id <Code>{x.document_id.slice(0, 8)}</Code>
                {x.limitations.map((l) => <p key={l} className="text-xs text-ink-muted">{l}</p>)}
                <span className="mt-1 inline-flex gap-2">
                  {x.state === "PENDING_VERIFICATION" ? <Button size="sm" onPress={() => verify.mutate(x.document_id)}>Verify</Button> : null}
                  {x.state !== "WITHDRAWN" ? <Button size="sm" variant="secondary" isDisabled={why.trim().length < 10} onPress={() => withdraw.mutate(x.document_id)}>Withdraw</Button> : null}
                </span>
              </li>
            ))}
          </ul>
        )}
      </QueryView>
      <TextField label="Withdrawal reason" value={why} onChange={setWhy} description="At least 10 characters" />
      <div className="mt-4 grid gap-3 sm:grid-cols-3">
        <Select label="Kind" value={f.kind} options={DOC_KINDS} onChange={(v) => setF({ ...f, kind: v })} />
        <Select label="Issuer" value={f.issuer} options={ISSUER_CLASSES} onChange={(v) => setF({ ...f, issuer: v })} />
        <TextField label="Source reference" value={f.ref} onChange={(v) => setF({ ...f, ref: v })} />
        <TextField label="Persons (member ids)" value={f.persons} onChange={(v) => setF({ ...f, persons: v })} description="Comma-separated" />
        <TextField label="Acts" value={f.powers} onChange={(v) => setF({ ...f, powers: v })} description="e.g. SIGN_AGREEMENT, AUTHORIZE_PAYMENT" />
        <TextField label="Signers required together" value={f.signers} onChange={(v) => setF({ ...f, signers: v.replace(/\D/g, "") })} />
        <TextField label="Effective from" type="date" value={f.from} onChange={(v) => setF({ ...f, from: v })} />
        <TextField label="Ends on" type="date" value={f.until} onChange={(v) => setF({ ...f, until: v })} description="Leave empty if it has no end date" />
      </div>
      <div className="mt-3">
        <Button isDisabled={!f.ref || !list(f.persons).length || !list(f.powers).length || !f.from} onPress={() => add.mutate({
          kind: f.kind, issuer_class: f.issuer, source_ref: f.ref, persons: list(f.persons), powers: list(f.powers).map((p) => p.toUpperCase()),
          signers_required: Number(f.signers || "1"), effective_from: new Date(`${f.from}T00:00:00`).toISOString(),
          expires_at: f.until ? new Date(`${f.until}T23:59:59`).toISOString() : undefined,
        })}>Record document</Button>
      </div>
    </Section>
  );
}

function CredentialsSection() {
  const [mandate, setMandate] = useState("");
  const [issued, setIssued] = useState<KP.Issued | null>(null);
  const [v, setV] = useState({ presentation: "", audience: "", action: "", amount: "", currency: "" });
  const [result, setResult] = useState<KP.Verification | null>(null);
  const issue = useCellMutation((api, id: string) => api.kyb.issueCredential(id), { onSuccess: setIssued, success: "Credential issued" });
  const check = useCellMutation((api, b: KP.VerifyIn) => api.kyb.verifyCredential(b), { onSuccess: setResult });
  const shown = result ? verdict(result) : null;
  return (
    <Section title="Authority credentials" hint="Signed by Zoiko as an evidence issuer. This is not a GLEIF vLEI or a qualified signature. It is issued only from an approved authority claim and a current mandate.">
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField label="Mandate id" value={mandate} onChange={setMandate} />
      </div>
      <div className="mt-3"><Button isDisabled={mandate.length !== 36} onPress={() => issue.mutate(mandate)}>Issue credential</Button></div>
      {issued ? (
        <Banner tone="ok" title={`Issued · valid until ${new Date(issued.valid_until).toLocaleDateString()}`}>
          <span className="block break-all text-xs" dir="ltr">{issued.credential}</span>
        </Banner>
      ) : null}
      <h3 className="mt-5 text-sm font-semibold">Verify a presented credential</h3>
      <div className="mt-2 grid gap-3 sm:grid-cols-2">
        <TextField label="Credential" value={v.presentation} onChange={(x) => setV({ ...v, presentation: x })} />
        <TextField label="Your audience" value={v.audience} onChange={(x) => setV({ ...v, audience: x })} description="Who is relying on it" />
        <TextField label="Action" value={v.action} onChange={(x) => setV({ ...v, action: x.toUpperCase() })} />
        <TextField label="Amount (minor units)" value={v.amount} onChange={(x) => setV({ ...v, amount: x.replace(/\D/g, "") })} />
        <TextField label="Currency" value={v.currency} onChange={(x) => setV({ ...v, currency: x.toUpperCase().slice(0, 3) })} />
      </div>
      <div className="mt-3">
        <Button isDisabled={!v.presentation || v.audience.length < 3 || !v.action} onPress={() => check.mutate({
          presentation: v.presentation.trim(), audience: v.audience, nonce: nonce(),
          transaction: { action: v.action, amount_minor: v.amount ? Number(v.amount) : undefined, currency: v.currency || undefined },
        })}>Verify</Button>
      </div>
      {shown && result ? (
        <Banner tone={shown.tone} title={shown.title}>
          Signature {result.signature?.toLowerCase() ?? "-"} · issuer {words(result.issuer_trust ?? "-")} · scope {words(result.claim_scope ?? "-")}
          {result.status_as_of ? ` · status as of ${new Date(result.status_as_of).toLocaleString()}` : ""}
        </Banner>
      ) : null}
    </Section>
  );
}
