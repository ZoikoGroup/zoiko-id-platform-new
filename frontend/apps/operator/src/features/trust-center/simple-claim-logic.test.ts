import type { TrustClaim, TrustEvidence } from "@zoiko/api-client";
import { describe, expect, it, vi } from "vitest";

import { addClaim, claimInput, evidenceInput, fingerprint, missing, type SimpleForm } from "./simple-claim-logic";

const f: SimpleForm = { text: " Data is encrypted at rest ", kind: "own", until: "2027-03-31", proofName: "Encryption note", company: "Zoiko iD", issuer: "Zoiko iD", service: "zoiko-id", countries: "gb, US" };
const digest = "a".repeat(64);
const today = "2026-12-16";

function api(known: Partial<TrustEvidence>[] = []) {
  return {
    evidence: vi.fn(async () => ({ items: known as TrustEvidence[] })),
    recordEvidence: vi.fn(async () => ({ evidence_id: "e1", digest, issuer_confirmed: false }) as TrustEvidence),
    confirmEvidence: vi.fn(async () => ({}) as TrustEvidence),
    draft: vi.fn(async () => ({ claim_id: "c1", revision: 1, content_hash: "h", evidence_digests: [digest], effective_class: "functionality" }) as unknown as TrustClaim),
    approve: vi.fn(async () => ({}) as TrustClaim),
    publish: vi.fn(async () => ({}) as TrustClaim),
  };
}

describe("the easy public claim", () => {
  it("the proof covers exactly what the claim says", () => {
    const e = evidenceInput(f, digest, today);
    const c = claimInput(f, digest);
    expect(e.legal_entity).toBe(c.entity_id);
    expect(e.products).toContain(c.service);
    expect(e.regions).toEqual(c.markets);
    expect(e.period_end).toBe(c.valid_until);
    expect(c.exact_text).toBe("Data is encrypted at rest");
  });

  it("says what is missing", () => {
    expect(missing(f, digest, today)).toBeNull();
    expect(missing(f, "", today)).toMatch(/file/);
    expect(missing({ ...f, until: "2026-01-01" }, digest, today)).toMatch(/passed/);
    expect(missing({ ...f, countries: "England" }, digest, today)).toMatch(/two-letter/);
  });

  it("one approver: records, confirms, approves each required role and publishes", async () => {
    const a = api();
    await expect(addClaim(a, f, digest, today, true)).resolves.toBe("published");
    expect(a.confirmEvidence).toHaveBeenCalledWith("e1");
    expect(a.approve.mock.calls.map((c: unknown[]) => c[2])).toEqual(["product", "security"]);
    expect(a.publish).toHaveBeenCalledWith("c1", 1, "h");
  });

  it("a team: stops after the draft, confirming and approving nothing", async () => {
    const a = api();
    await expect(addClaim(a, f, digest, today, false)).resolves.toBe("sent");
    expect(a.confirmEvidence).not.toHaveBeenCalled();
    expect(a.approve).not.toHaveBeenCalled();
    expect(a.publish).not.toHaveBeenCalled();
  });

  it("uses the proof already on record for the same file", async () => {
    const a = api([{ evidence_id: "e0", digest, issuer_confirmed: true }]);
    await addClaim(a, f, digest, today, true);
    expect(a.recordEvidence).not.toHaveBeenCalled();
    expect(a.confirmEvidence).not.toHaveBeenCalled();
  });

  it("fingerprints a file with SHA-256", async () => {
    await expect(fingerprint({ arrayBuffer: async () => new TextEncoder().encode("abc").buffer as ArrayBuffer })).resolves.toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });
});
