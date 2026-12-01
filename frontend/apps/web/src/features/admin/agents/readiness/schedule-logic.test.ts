import { describe, expect, it } from "vitest";

import { fieldIssues, readinessMessage, reasonText, unreadText } from "./logic";
import {
  LIMIT_SPECS,
  limitsChanged,
  limitsFromForm,
  limitsToForm,
  planLimitsSentence,
  scheduleFromText,
  scheduleProblem,
  scheduleSentence,
  scheduleToText,
} from "./schedule-logic";

describe("schedule text", () => {
  it("round trips every kind", () => {
    for (const text of ["none", "daily@07:00", "weekly@0@07:30", "weekly@6@23:59", "monthly@15@06:05", "monthly@01@00:00"]) {
      expect(scheduleToText(scheduleFromText(text))).toBe(text);
    }
  });

  it("shows text it does not understand as not scheduled, never guessed", () => {
    expect(scheduleFromText("hourly").kind).toBe("none");
    expect(scheduleFromText("daily@7:00").kind).toBe("none");
    expect(scheduleFromText(undefined).kind).toBe("none");
  });

  it("asks for a time and a day from 1 to 28", () => {
    expect(scheduleProblem({ kind: "daily", time: "", weekday: "0", day: "1" })).toMatch(/time of day/);
    expect(scheduleProblem({ kind: "monthly", time: "07:00", weekday: "0", day: "29" })).toMatch(/1 to 28/);
    expect(scheduleProblem({ kind: "monthly", time: "07:00", weekday: "0", day: "28" })).toBeNull();
    expect(scheduleToText({ kind: "monthly", time: "07:00", weekday: "0", day: "29" })).toBe("none"); // never sends an invalid schedule
  });

  it("says it in plain words with the zone", () => {
    expect(scheduleSentence(scheduleFromText("weekly@0@07:00"))).toBe("Every Monday at 07:00 UTC");
    expect(scheduleSentence(scheduleFromText("daily@06:05"))).toBe("Every day at 06:05 UTC");
    expect(scheduleSentence(scheduleFromText("monthly@15@07:00"))).toBe("On day 15 of every month at 07:00 UTC");
    expect(scheduleSentence(scheduleFromText("none"))).toMatch(/person starts each run/);
  });
});

describe("limits form", () => {
  const empty = limitsToForm(undefined);

  it("empty means no limit", () => {
    const { values, issues } = limitsFromForm(empty);
    expect(issues).toEqual({});
    expect(Object.values(values).every((v) => v === null)).toBe(true);
  });

  it("checks ranges in words and the month against the day", () => {
    const { issues } = limitsFromForm({ ...empty, runs_per_day: "0", records_per_run: "501", proposals_per_run: "2.5" });
    expect(issues.runs_per_day).toMatch(/1 to 1,000/);
    expect(issues.records_per_run).toMatch(/1 to 500/);
    expect(issues.proposals_per_run).toBeDefined();
    expect(limitsFromForm({ ...empty, runs_per_day: "5", runs_per_month: "2" }).issues.runs_per_month).toMatch(/fewer runs than a day/);
    expect(limitsFromForm({ ...empty, cost_units_per_month: "0" }).issues).toEqual({}); // zero cost units is allowed
  });

  it("offers Save only for a change", () => {
    const saved = { runs_per_day: 4, runs_per_month: null, records_per_run: null, proposals_per_run: null, open_proposals: null, cost_units_per_month: null };
    expect(limitsChanged(limitsToForm(saved), saved)).toBe(false);
    expect(limitsChanged({ ...limitsToForm(saved), runs_per_day: "5" }, saved)).toBe(true);
    expect(LIMIT_SPECS).toHaveLength(6);
  });
});

describe("the plan's limits in words", () => {
  const plan = { plan_code: "BUSINESS", limits: { runs_per_day: 4, runs_per_month: 60, proposals_per_run: 25, open_proposals: 200 }, counts_now: false, status: "ENGINEERING_DEFAULT" as const };
  it("says what the plan allows, whether it counts, and that the numbers are unapproved", () => {
    const s = planLimitsSentence(plan);
    expect(s).toMatch(/Business plan allows up to 4 runs a day, 60 a month, 25 proposals a run, 200 proposals waiting/);
    expect(s).toMatch(/do not block anything yet/);
    expect(s).toMatch(/not approved/);
  });
  it("is quiet about approval once confirmed and says when it counts", () => {
    const s = planLimitsSentence({ ...plan, counts_now: true, status: "CONFIRMED" });
    expect(s).toMatch(/These count now/);
    expect(s).not.toMatch(/not approved/);
  });
  it("says a plan with no numbers sets no limit, and nothing for no plan", () => {
    expect(planLimitsSentence({ ...plan, plan_code: "ENTERPRISE", limits: { runs_per_day: null, runs_per_month: null, proposals_per_run: null, open_proposals: null } })).toMatch(/sets no limit/);
    expect(planLimitsSentence(undefined)).toBe("");
  });
});

describe("labels for the new codes", () => {
  it("every new reason, message and unread code reads as words", () => {
    for (const code of ["BUDGET_POLICY_DENY", "RUNS_PER_DAY_EXCEEDED", "RUNS_PER_MONTH_EXCEEDED", "QUEUE_FULL", "COST_CAP_REACHED", "SCHEDULE_PAUSED_AFTER_FAILURES"]) {
      expect(reasonText(code)).not.toBe(code);
    }
    for (const code of ["SCHEDULES_DISABLED", "SCHEDULE_INVALID", "LIMIT_INVALID", "REVISION_CONFLICT"]) {
      expect(readinessMessage(code, "fallback")).not.toBe("fallback");
    }
    expect(unreadText("MORE_FINDINGS_THAN_THE_PROPOSAL_LIMIT")).toMatch(/proposal limit/);
    expect(fieldIssues(undefined)).toEqual({});
  });
});
