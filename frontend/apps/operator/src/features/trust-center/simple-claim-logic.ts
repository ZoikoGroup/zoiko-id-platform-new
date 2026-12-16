/** The easy way to add a public claim: what the few answers on the screen turn into, and the calls made in order. Every check stays the cell's: this only fills in the forms a person used to fill in by hand. */
import type { TrustClaim, TrustClaimInput, TrustEvidence, TrustEvidenceInput, TrustRole } from "@zoiko/api-client";

export type ProofKind = "certificate" | "report" | "own";

export const PROOF_KINDS: { id: ProofKind; label: string; description: string }[] = [
  { id: "own", label: "Our own document", description: "For a fact about the product, such as how data is handled. Not enough for a certification." },
  { id: "report", label: "Audit or test report", description: "For example a SOC 2 report or a penetration test." },
  { id: "certificate", label: "Certificate", description: "For example an ISO 27001 certificate." },
];

const KIND: Record<ProofKind, { evidence: TrustEvidenceInput["evidence_type"]; claim: string }> = {
  own: { evidence: "self_assessment", claim: "functionality" },
  report: { evidence: "report", claim: "third_party_assessment" },
  certificate: { evidence: "certificate", claim: "certification" },
};

/** Who must approve each kind of claim. Mirrors REQUIRED_ROLES in the cell, which is what decides. */
const REQUIRED_ROLES: Record<string, TrustRole[]> = {
  numerical: ["finance", "product"],
  certification: ["security", "legal"],
  third_party_assessment: ["security", "legal"],
  legal: ["legal", "privacy"],
  customer_endorsement: ["marketing", "legal"],
  sla: ["sre", "legal"],
  functionality: ["product", "security"],
  roadmap: ["product", "legal"],
};

export type SimpleForm = {
  text: string;
  kind: ProofKind;
  until: string;
  proofName: string;
  company: string;
  issuer: string;
  service: string;
  countries: string;
};

export function countryCodes(s: string): string[] {
  return [...new Set(s.toUpperCase().split(/[\s,]+/).filter(Boolean))];
}

/** What is still missing before Continue can be pressed, in words; null when nothing is. */
export function missing(f: SimpleForm, digest: string, today: string): string | null {
  if (f.text.trim().length < 3) return "Write what you want to tell customers.";
  if (!digest) return "Choose the file that proves it.";
  if (!f.until) return "Say until when the proof is valid.";
  if (f.until < today) return "That date has already passed.";
  if (f.proofName.trim().length < 2) return "Give the proof a name, under More options.";
  if (f.company.trim().length < 2 || f.issuer.trim().length < 2 || f.service.trim().length < 2) return "Fill in the company, issuer and service, under More options.";
  const codes = countryCodes(f.countries);
  if (!codes.length || codes.some((c) => !/^[A-Z]{2}$/.test(c))) return "Countries are two-letter codes, such as GB, US.";
  return null;
}

export function evidenceInput(f: SimpleForm, digest: string, today: string): TrustEvidenceInput {
  return {
    digest,
    evidence_type: KIND[f.kind].evidence,
    scheme: f.proofName.trim().slice(0, 80),
    issuer: f.issuer.trim(),
    legal_entity: f.company.trim(),
    holder: "zoiko",
    products: [f.service.trim()],
    regions: countryCodes(f.countries),
    period_start: today,
    period_end: f.until,
  };
}

export function claimInput(f: SimpleForm, digest: string): TrustClaimInput {
  return {
    exact_text: f.text.trim(),
    locale: "en-US",
    claim_type: KIND[f.kind].claim,
    entity_id: f.company.trim(),
    service: f.service.trim(),
    markets: countryCodes(f.countries),
    channels: ["trust_center"],
    evidence_digests: [digest],
    valid_until: f.until,
  };
}

type Api = {
  evidence: () => Promise<{ items: TrustEvidence[] }>;
  recordEvidence: (body: TrustEvidenceInput) => Promise<TrustEvidence>;
  confirmEvidence: (id: string) => Promise<TrustEvidence>;
  draft: (body: TrustClaimInput) => Promise<TrustClaim>;
  approve: (id: string, revision: number, role: TrustRole, digests: string[]) => Promise<TrustClaim>;
  publish: (id: string, revision: number, hash: string) => Promise<TrustClaim>;
};

/** Record the proof (once per file) and write the claim. With one approver it is then confirmed, approved in each required role and published; with a team it stops and waits for the reviewers. */
export async function addClaim(api: Api, f: SimpleForm, digest: string, today: string, singleApprover: boolean): Promise<"published" | "sent"> {
  const known = (await api.evidence()).items.find((e) => e.digest === digest);
  const proof = known ?? (await api.recordEvidence(evidenceInput(f, digest, today)));
  if (singleApprover && !proof.issuer_confirmed) await api.confirmEvidence(proof.evidence_id);
  const claim = await api.draft(claimInput(f, digest));
  if (!singleApprover) return "sent";
  for (const role of REQUIRED_ROLES[claim.effective_class] ?? []) await api.approve(claim.claim_id, claim.revision, role, claim.evidence_digests);
  await api.publish(claim.claim_id, claim.revision, claim.content_hash);
  return "published";
}

export async function fingerprint(file: Pick<Blob, "arrayBuffer">): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", new Uint8Array(await file.arrayBuffer()));
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0")).join("");
}
