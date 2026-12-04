import type { PassNotice, PassSchema } from "@zoiko/api-client";

export const PASS_GRADES = ["FACE_MATCH_NO_LIVENESS", "AUTOMATED_NO_CHIP", "REVIEWED_NO_CHIP", "CHIP_VERIFIED"] as const;
export const PASS_FORMATS = ["SD_JWT_VC", "W3C_VC_JOSE", "MSO_MDOC"] as const;
const SCHEMA_ID = /^[a-z][a-z0-9_.-]{1,63}$/;

/** The schema a person is offered: the newest approved one for their market that allows the format the page uses. Null when none: the page then says nothing, because a Pass is optional. */
export function pickSchema(items: readonly PassSchema[] | undefined, market: string, format = "SD_JWT_VC"): PassSchema | null {
  const mine = (items ?? []).filter((s) => s.status === "APPROVED" && s.market.toUpperCase() === market.toUpperCase() && s.allowed_formats.includes(format));
  return [...mine].sort((a, b) => b.version - a.version)[0] ?? null;
}

/** What to tell a person whose notice is not offered. Reason codes stay out of sight. */
export function ineligibleText(n: Pick<PassNotice, "eligible" | "fallback">): string | null {
  if (n.eligible) return null;
  return "A Zoiko iD Pass is not available for this check. Your verification is complete and unchanged; you can still prove who you are the usual way.";
}

/** Enrolling is its own choice: the person must tick it themselves, and the notice they read must be the exact one they answer. */
export function canAccept(input: { ticked: boolean; digest: string | null }): boolean {
  return input.ticked && !!input.digest;
}

export type SchemaForm = { id: string; market: string; claims: string; assertions: string; grade: string; formats: string[]; ageDays: string };

/** The proposal body, or why it cannot be sent. One claim per line as `claim: assertion, assertion`; a claim must cite at least one assertion. */
export function schemaBody(f: SchemaForm): { body: import("@zoiko/api-client").PassSchemaIn | null; problem: string | null } {
  if (!SCHEMA_ID.test(f.id)) return { body: null, problem: "The schema name is lower-case letters, digits, dot, dash or underscore, starting with a letter." };
  if (!/^[A-Za-z]{2}$/.test(f.market)) return { body: null, problem: "The market is a two-letter country code." };
  const claims = f.claims
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      const [claim = "", rest = ""] = l.split(":");
      return { claim: claim.trim(), required_assertions: [...new Set(rest.split(",").map((x) => x.trim()).filter(Boolean))] };
    });
  if (claims.length === 0 || claims.length > 20) return { body: null, problem: "Add 1 to 20 claims, one per line." };
  if (claims.some((c) => c.claim.length < 2 || c.claim.length > 64 || c.required_assertions.length === 0)) return { body: null, problem: "Each line is `claim: assertion, assertion` and cites at least one assertion." };
  if (!(PASS_GRADES as readonly string[]).includes(f.grade)) return { body: null, problem: "Choose the lowest grade accepted." };
  if (f.formats.length === 0) return { body: null, problem: "Choose at least one format." };
  const days = Number(f.ageDays);
  if (!Number.isInteger(days) || days < 1 || days > 3650) return { body: null, problem: "How old the source may be is 1 to 3650 days." };
  return { body: { schema_id: f.id, market: f.market.toUpperCase(), claims, min_grade: f.grade, allowed_formats: f.formats, max_source_age_days: days }, problem: null };
}
