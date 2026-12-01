import type { ReadinessLimitValues, ReadinessPlanLimits } from "@zoiko/api-client";

/* Pure rules for the schedule step and the limits card of the access readiness agent. The server validates and decides everything; these only turn
 * the screen's fields into the texts and numbers the API takes, and say in plain words what they mean. */

export type ScheduleKind = "none" | "daily" | "weekly" | "monthly";
export type ScheduleForm = { kind: ScheduleKind; time: string; weekday: string; day: string };

export const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"] as const;
export const NO_SCHEDULE: ScheduleForm = { kind: "none", time: "07:00", weekday: "0", day: "1" };

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** The form a stored schedule text becomes. Text the screen does not understand is shown as "not scheduled", never guessed at. */
export function scheduleFromText(text: string | undefined | null): ScheduleForm {
  if (!text || text === "none") return { ...NO_SCHEDULE };
  const daily = /^daily@(\d\d:\d\d)$/.exec(text);
  if (daily?.[1]) return { ...NO_SCHEDULE, kind: "daily", time: daily[1] };
  const weekly = /^weekly@([0-6])@(\d\d:\d\d)$/.exec(text);
  if (weekly?.[1] && weekly[2]) return { ...NO_SCHEDULE, kind: "weekly", weekday: weekly[1], time: weekly[2] };
  const monthly = /^monthly@(\d\d)@(\d\d:\d\d)$/.exec(text);
  if (monthly?.[1] && monthly[2]) return { ...NO_SCHEDULE, kind: "monthly", day: String(Number(monthly[1])), time: monthly[2] };
  return { ...NO_SCHEDULE };
}

/** What is wrong with the schedule fields, in words, or null. The server checks again. */
export function scheduleProblem(f: ScheduleForm): string | null {
  if (f.kind === "none") return null;
  if (!TIME.test(f.time)) return "Choose a time of day, for example 07:00.";
  if (f.kind === "monthly") {
    const d = Number(f.day);
    if (!Number.isInteger(d) || d < 1 || d > 28) return "Choose a day of the month from 1 to 28, so every month has it.";
  }
  return null;
}

/** The text the API takes (none, daily@HH:MM, weekly@D@HH:MM, monthly@DD@HH:MM), or "none" while the fields are not valid. */
export function scheduleToText(f: ScheduleForm): string {
  if (f.kind === "none" || scheduleProblem(f)) return "none";
  if (f.kind === "daily") return `daily@${f.time}`;
  if (f.kind === "weekly") return `weekly@${f.weekday}@${f.time}`;
  return `monthly@${String(Number(f.day)).padStart(2, "0")}@${f.time}`;
}

/** "Every Monday at 07:00 UTC". Times are always UTC; the screen says so. */
export function scheduleSentence(f: ScheduleForm): string {
  if (f.kind === "none") return "Not scheduled. A person starts each run.";
  if (scheduleProblem(f)) return "Finish the fields to see when it will run.";
  if (f.kind === "daily") return `Every day at ${f.time} UTC`;
  if (f.kind === "weekly") return `Every ${WEEKDAYS[Number(f.weekday)] ?? "Monday"} at ${f.time} UTC`;
  return `On day ${Number(f.day)} of every month at ${f.time} UTC`;
}

export const SCHEDULE_KIND_OPTIONS: { id: ScheduleKind; label: string; description: string }[] = [
  { id: "none", label: "Not scheduled", description: "A person starts each run. This is the default." },
  { id: "daily", label: "Every day", description: "The most often it can run." },
  { id: "weekly", label: "Every week", description: "On one day of the week." },
  { id: "monthly", label: "Every month", description: "On one day from 1 to 28." },
];

/* ------------------------------------------------------------------ limits */

/** The plan's limits in plain words, for the line above the limits form. Empty when the plan sets none. */
export function planLimitsSentence(plan: ReadinessPlanLimits | undefined): string {
  if (!plan) return "";
  const l = plan.limits;
  const parts = [
    l.runs_per_day != null ? `${l.runs_per_day} run${l.runs_per_day === 1 ? "" : "s"} a day` : null,
    l.runs_per_month != null ? `${l.runs_per_month} a month` : null,
    l.proposals_per_run != null ? `${l.proposals_per_run} proposals a run` : null,
    l.open_proposals != null ? `${l.open_proposals} proposals waiting` : null,
  ].filter((x): x is string => x !== null);
  const plan_name = plan.plan_code.charAt(0) + plan.plan_code.slice(1).toLowerCase();
  if (!parts.length) return `Your ${plan_name} plan sets no limit on the agent.`;
  const when = plan.counts_now ? "These count now." : "These are shown for information: they do not block anything yet.";
  const signed = plan.status === "CONFIRMED" ? "" : " The numbers are a proposal that Commercial and Finance have not approved.";
  return `Your ${plan_name} plan allows up to ${parts.join(", ")}. ${when}${signed}`;
}

export type LimitField = keyof ReadinessLimitValues;
export type LimitSpec = { id: LimitField; label: string; help: string; min: number; max: number | null };

export const LIMIT_SPECS: LimitSpec[] = [
  { id: "runs_per_day", label: "Runs per day", help: "For each agent, counting the last 24 hours. A run over the limit is refused and recorded.", min: 1, max: 1000 },
  { id: "runs_per_month", label: "Runs per month", help: "For each agent, counting the last 30 days. It cannot be below runs per day.", min: 1, max: 10000 },
  { id: "records_per_run", label: "Records per run", help: "Lowers how many records one run may read. Never above 500.", min: 1, max: 500 },
  { id: "proposals_per_run", label: "Proposals per run", help: "Findings past this are counted and said, not raised, and the run is marked incomplete. Nothing is closed.", min: 1, max: 500 },
  { id: "open_proposals", label: "Proposals waiting for a person", help: "A new run is refused while this many are waiting, so the queue cannot grow without end.", min: 1, max: 100000 },
  { id: "cost_units_per_month", label: "Cost units per month", help: "The agent makes no paid call today, so this is always zero. The limit is here so a paid step starts under one.", min: 0, max: null },
];

export type LimitForm = Record<LimitField, string>;

export function limitsToForm(values: ReadinessLimitValues | undefined): LimitForm {
  const out = {} as LimitForm;
  for (const s of LIMIT_SPECS) out[s.id] = values?.[s.id] == null ? "" : String(values[s.id]);
  return out;
}

/** Empty means no limit. Returns the values to send, or the problems by field. */
export function limitsFromForm(form: LimitForm): { values: ReadinessLimitValues; issues: Partial<Record<LimitField, string>> } {
  const values = {} as ReadinessLimitValues;
  const issues: Partial<Record<LimitField, string>> = {};
  for (const s of LIMIT_SPECS) {
    const raw = form[s.id].trim();
    if (raw === "") {
      values[s.id] = null;
      continue;
    }
    const n = Number(raw);
    if (!Number.isInteger(n) || n < s.min || (s.max !== null && n > s.max)) {
      issues[s.id] = s.max === null ? `Use a whole number of ${s.min} or more, or leave it empty for no limit.` : `Use a whole number from ${s.min} to ${s.max.toLocaleString("en")}, or leave it empty for no limit.`;
      values[s.id] = null;
    } else values[s.id] = n;
  }
  const { runs_per_day: day, runs_per_month: month } = values;
  if (!issues.runs_per_month && day !== null && month !== null && month < day) issues.runs_per_month = "A month cannot allow fewer runs than a day.";
  return { values, issues };
}

/** True when the form differs from what is saved, so Save is offered only for a change. */
export function limitsChanged(form: LimitForm, saved: ReadinessLimitValues | undefined): boolean {
  const base = limitsToForm(saved);
  return LIMIT_SPECS.some((s) => form[s.id].trim() !== base[s.id]);
}
