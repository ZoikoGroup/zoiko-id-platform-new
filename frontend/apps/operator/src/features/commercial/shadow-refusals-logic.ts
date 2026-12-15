export type Refusal = { tenant_id: string; kind: string; item: string; plan_code: string; reason: string; first_seen: string; last_seen: string; times: number };

const COLUMNS = ["tenant_id", "kind", "item", "plan_code", "reason", "first_seen", "last_seen", "times"] as const;

/** A cell that starts like a spreadsheet formula is quoted as text, so opening the file runs nothing. */
export function refusalsCsv(items: Refusal[]): string {
  const cell = (v: unknown) => {
    const s = String(v);
    return `"${(/^[=+\-@]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`;
  };
  return [COLUMNS.join(","), ...items.map((r) => COLUMNS.map((c) => cell(r[c])).join(","))].join("\n");
}
