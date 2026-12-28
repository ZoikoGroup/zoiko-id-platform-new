import type { VerifyUnlimitedCompany } from "@zoiko/api-client";

/** Why the form cannot be sent yet, or null. The cell checks the same rules again. */
export function grantProblem(reason: string): string | null {
  return reason.trim().length < 10 ? "Say why in at least 10 characters." : null;
}

export function matching(rows: readonly VerifyUnlimitedCompany[], search: string): VerifyUnlimitedCompany[] {
  const want = search.trim().toLowerCase();
  return want ? rows.filter((r) => r.company.toLowerCase().includes(want) || r.tenant_id.startsWith(want)) : [...rows];
}
