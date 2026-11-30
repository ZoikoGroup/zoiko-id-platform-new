/** ZID-CP-WF06 KYB+: claims kept apart, research leads, authority documents, mandate limits, authority credentials and their verifier. */

export type ClaimFamily = "LEGAL_EXISTENCE" | "OWNERSHIP_CONTROL" | "PERSON_IDENTITY" | "AUTHORITY";

export type CurrentCase = { case_id: string; jurisdiction: string; legal_form: string | null; status: string };

export type ClaimDecision = {
  decision_id: string; case_id: string; claim: ClaimFamily; version: number; state: string; reason_codes: string[]; rationale: string;
  evidence_refs: string[]; policy_version: string; maker: string; made_at: string; status: "PROPOSED" | "FINALIZED" | "RETURNED"; checker: string | null;
  checked_at: string | null;
};

export type Claims = { case_id: string; claims: Record<ClaimFamily, { state: string; version: number; decision: ClaimDecision | null; pending: ClaimDecision[] }> };

export type ClaimProposalIn = { state: string; reason_codes: string[]; rationale: string; evidence_refs: string[]; policy_version: string; expected_version: number };

export type Citation = { source_ref: string; issuer: string; retrieved_at: string; license: string; quote?: string };

export type Lead = {
  lead_id: string; case_id: string; target: string; proposal: Record<string, unknown>; citations: Citation[]; origin: "ANALYST" | "AI_ASSISTANT";
  model_version: string | null; status: "QUARANTINED" | "UNSUPPORTED" | "ACCEPTED" | "REJECTED"; created_by: string; created_at: string;
  decided_by: string | null; reason: string | null; graph_id: string | null;
};

export type LeadIn = {
  target: string; proposal: { owner: string; owned: string; owner_kind: string; percent?: string; control?: boolean; control_type?: string };
  citations: Citation[]; origin: "ANALYST" | "AI_ASSISTANT"; model_version?: string;
};

export type AuthorityDocument = {
  document_id: string; case_id: string; kind: string; issuer_class: string; source_ref: string; proof_id: string | null; document_hash: string | null;
  persons: string[]; powers: string[]; signers_required: number; effective_from: string; expires_at: string | null; recorded_by: string;
  verified_by: string | null; state: string; limitations: string[]; mandates_revoked?: number;
};

export type AuthorityDocumentIn = {
  kind: string; issuer_class: string; source_ref: string; document_hash?: string; persons: string[]; powers: string[]; signers_required: number;
  effective_from: string; expires_at?: string;
};

export type UseDecision = { decision: "ALLOW" | "DENY"; reason: string; mandate_id: string };

export type Issued = { credential_id: string; credential: string; valid_until: string; issuer_trust: string };

export type VerifyIn = {
  presentation: string; audience: string; nonce: string; transaction: { action: string; amount_minor?: number; currency?: string };
  status_token?: string; status_max_age_seconds?: number;
};

export type Verification = {
  decision: "AUTHORIZED" | "NOT_AUTHORIZED" | "UNKNOWN_CURRENT_STATUS"; reason: string; signature?: string; issuer_trust?: string;
  claim_scope?: string; status_as_of?: string;
};
