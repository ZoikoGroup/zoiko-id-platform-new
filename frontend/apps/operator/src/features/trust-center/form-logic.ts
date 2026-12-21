/** Pure checks for the Trust Center operator forms (ZID-CP-WF12; CR-174). The cell validates everything again; these only keep a button from being offered for an obviously unfinished form. */

export function splitList(s: string): string[] {
  return s.split(/[,\n]+/).map((x) => x.trim()).filter(Boolean);
}

const HEX64 = /^[0-9a-f]{64}$/;

export function evidenceReady(f: { digest: string; scheme: string; issuer: string; legal_entity: string; holder: string; products: string; period_start: string; period_end: string }): boolean {
  return HEX64.test(f.digest) && f.scheme.trim().length >= 2 && f.issuer.trim().length >= 2 && f.legal_entity.trim().length >= 2 && f.holder.trim().length >= 2 && splitList(f.products).length > 0 && f.period_start !== "" && f.period_end !== "" && f.period_end >= f.period_start;
}

export function figureReady(f: { service: string; region: string; window_label: string; numerator: string; denominator: string; source_ref: string }): boolean {
  const good = Number(f.numerator);
  const all = Number(f.denominator);
  return /^[a-z][a-z0-9_-]{1,62}$/.test(f.service) && /^[a-z0-9-]{2,24}$/.test(f.region) && /^\d{4}-\d{2}(-\d{2})?$/.test(f.window_label) && f.numerator !== "" && f.denominator !== "" && Number.isInteger(good) && Number.isInteger(all) && all > 0 && good <= all && f.source_ref.trim().length >= 3;
}

/** Schemes an operator is most likely to record. The first three are the ones the cell ties to one kind of evidence. */
export const SCHEMES: { id: string; kind: string }[] = [
  { id: "SOC 2", kind: "report" },
  { id: "ISO 27001", kind: "certificate" },
  { id: "FedRAMP", kind: "program_listing" },
  { id: "Penetration test", kind: "assessment" },
];
export const OTHER = "__other__";

/** The kind of evidence a known scheme goes with; null for a scheme the list does not know. */
export function kindForScheme(scheme: string): string | null {
  return SCHEMES.find((s) => s.id.toLowerCase() === scheme.trim().toLowerCase())?.kind ?? null;
}

/** The last `count` whole calendar months before `now`, newest first, as the counting window the cell expects ("2026-11"). */
export function monthOptions(now: Date, count = 12): { id: string; label: string }[] {
  const out: { id: string; label: string }[] = [];
  for (let i = 1; i <= count; i++) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    out.push({ id: `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`, label: d.toLocaleString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }) });
  }
  return out;
}

/** Add the value to the list, or take it out when it is there already. */
export function toggled(list: readonly string[], value: string): string[] {
  return list.includes(value) ? list.filter((x) => x !== value) : [...list, value];
}

export const ADVISORY_KINDS = [
  { id: "PUBLISH", label: "Publish: the first public version", description: "Tells customers about the incident." },
  { id: "UPDATE", label: "Update: new information", description: "Adds to what was published." },
  { id: "CORRECTION", label: "Correction: an earlier version was wrong", description: "Needs a reason." },
  { id: "RESOLVE", label: "Resolve: the incident is over", description: "Says the service is back to normal." },
  { id: "POSTMORTEM", label: "Post-incident review", description: "The write-up after the incident." },
];
