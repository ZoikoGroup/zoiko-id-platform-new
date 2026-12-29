import { describe, expect, it } from "vitest";

import { failureSummary, stageShares, topRefusal, ago, basis, lagMinutes, rangeLabel, shortLabel, sourceName, summary, countText, dayLabel, dayTotals, fillDays, placeLabels, niceScale, defaultWindow, scheduleProblem, timezoneOptions, failureHeadline, label, shown, splitRefusals, viewOf, VIEWS } from "./logic";

describe("Command Center figures (WF-02 truthfulness rules)", () => {
  it("has the five governed views and falls back to the overview", () => {
    expect(VIEWS).toHaveLength(5);
    expect(viewOf("failures")).toBe("failures");
    expect(viewOf("conversion")).toBe("overview");
    expect(viewOf("decisions")).toBe("overview");
    expect(viewOf("definitions")).toBe("overview");
    expect(viewOf("access")).toBe("overview");
    expect(viewOf("economics")).toBe("overview"); // a bookmark to a removed tab lands on the overview
    expect(viewOf("../admin")).toBe("overview");
  });

  it("never shows a withheld or missing figure as a value", () => {
    expect(shown(0.8891, "ratio")).toBe("88.9%");
    expect(shown(0, "count")).toBe("0");
    expect(shown(null, "ratio")).toBe("No data");
    expect(shown(0.5, "ratio", true)).toBe("Withheld");
    expect(shown(150, "seconds")).toBe("2.5 min");
  });

  it("puts the denominator and definition version under every headline figure (Q10)", () => {
    expect(basis({ numerator: 889, denominator: 1000, definition_version: "1.0", suppressed: false, unit: "ratio" })).toBe("889 of 1000 · definition v1.0");
    expect(basis({ numerator: null, denominator: null, definition_version: "1.0", suppressed: true, unit: "ratio" })).toMatch(/Fewer than the minimum group/);
  });

  it("labels sandbox data as sandbox, never as observed production (Q11)", () => {
    expect(label("OBSERVED", "SANDBOX").text).toMatch(/Sandbox/);
    expect(label("OBSERVED", "OBSERVED").text).toBe("Observed");
    expect(label("PROVISIONAL", "OBSERVED").tone).toBe("warn");
  });

  it("defaults to the last seven days in the person's timezone", () => {
    const w = defaultWindow(new Date("2026-11-25T23:30:00Z"), "Asia/Kolkata");
    expect(w.to).toBe("2026-11-26");
    expect(w.from).toBe("2026-11-20");
  });
});

describe("why verifications fail", () => {
  const row = (who: "applicant" | "integration", code: string, count: number | null, suppressed = false) =>
    ({ code, who, what: `${code} happened.`, todo: "Fix it", status: 422, count, sessions: count, last_at: null, suppressed }) as never;

  it("never shows a withheld count as zero", () => {
    expect(countText(null)).toBe("Withheld");
    expect(countText(5, true)).toBe("Withheld");
    expect(countText(0)).toBe("0");
    expect(countText(1234)).toBe("1,234");
  });

  it("splits refusals by who can fix them", () => {
    const s = splitRefusals([row("applicant", "A", 3), row("integration", "B", 2), row("applicant", "C", 1)]);
    expect(s.applicant.map((r) => r.code)).toEqual(["A", "C"]);
    expect(s.integration.map((r) => r.code)).toEqual(["B"]);
  });

  it("says how long ago in words", () => {
    const now = new Date("2026-12-07T12:00:00Z");
    expect(ago(null, now)).toBe("never");
    expect(ago("2026-12-07T11:59:30Z", now)).toBe("just now");
    expect(ago("2026-12-07T11:30:00Z", now)).toBe("30 min ago");
    expect(ago("2026-12-07T09:00:00Z", now)).toBe("3 h ago");
    expect(ago("2026-12-04T12:00:00Z", now)).toBe("3 days ago");
  });

  it("leads with the answer, and explains a withheld window", () => {
    const base = { min_group: 20, refusals: [row("applicant", "CAPTURE_REFUSED", 11)] };
    expect(failureHeadline({ ...base, sessions: { total: null, decided: null, unfinished: null } })).toContain("withheld");
    expect(failureHeadline({ ...base, sessions: { total: 0, decided: 0, unfinished: 0 } })).toBe("No sessions were started in this window.");
    expect(failureHeadline({ ...base, sessions: { total: 19, decided: 2, unfinished: 17 } })).toBe("19 sessions started · 17 not finished · most common stop: capture_refused happened");
  });
});

describe("the daily chart", () => {
  it("puts gridlines on whole numbers, with the top at or above the data", () => {
    expect(niceScale(0)).toEqual({ top: 4, step: 1 });
    expect(niceScale(3)).toEqual({ top: 4, step: 1 });
    expect(niceScale(7)).toEqual({ top: 8, step: 2 });
    expect(niceScale(19)).toEqual({ top: 20, step: 5 });
    expect(niceScale(23)).toEqual({ top: 25, step: 5 });
    expect(niceScale(130)).toEqual({ top: 150, step: 50 });
  });

  it("names a day from a plain date, whatever the viewer's timezone", () => {
    expect(dayLabel("2026-12-04")).toBe("4 Dec");
    expect(dayLabel("2026-01-31")).toBe("31 Jan");
  });

  it("totals the days shown and counts the withheld ones apart, never as zero", () => {
    const t = dayTotals([
      { day: "2026-12-04", started: 10, verified: 6, not_verified: 1, unfinished: 3 },
      { day: "2026-12-05", started: null, verified: null, not_verified: null, unfinished: null, suppressed: true },
      { day: "2026-12-06", started: 4, verified: 4, not_verified: 0, unfinished: 0 },
    ]);
    expect(t).toEqual({ started: 14, verified: 10, not_verified: 1, unfinished: 3, withheld: 1 });
  });
});

describe("top summary and header chips", () => {
  const src = (source: string, lag_seconds: number, stale: boolean) => ({ source, last_event_at: "", last_ingested_at: "", lag_seconds, stale, accepted: 1, late: 0, rejected: 0 });

  it("says the figures are provisional when a source is behind, naming it and how long", () => {
    const s = summary("PROVISIONAL", [src("verification", 63_420, true), src("webhook", 63_420, true)]);
    expect(s.tone).toBe("warn");
    expect(s.title).toMatch(/provisional/);
    expect(s.body).toBe("verification and webhook last sent an event 1057 minutes ago, so figures that depend on them are not live.");
  });

  it("says up to date only when every source is fresh, and says nothing was recorded when there are no sources", () => {
    expect(summary("OBSERVED", [src("verification", 120, false)]).tone).toBe("ok");
    expect(summary("NO_DATA", []).tone).toBe("neutral");
  });

  it("counts minutes from the most recent event", () => {
    expect(lagMinutes([src("a", 600, false), src("b", 120, false)])).toBe(2);
    expect(lagMinutes([])).toBeNull();
    expect(sourceName("webhook_delivery")).toBe("webhook delivery");
  });

  it("gives a short pill label, and never calls sandbox data observed", () => {
    expect(shortLabel("PROVISIONAL", "OBSERVED").text).toBe("Provisional");
    expect(shortLabel("OBSERVED", "OBSERVED").text).toBe("Observed");
    expect(shortLabel("OBSERVED", "SANDBOX").text).toBe("Sandbox");
    expect(shortLabel("NO_DATA", undefined).text).toBe("No data yet");
  });

  it("writes the date range the way a person reads it", () => {
    expect(rangeLabel("2026-12-02", "2026-12-08")).toBe("2–8 Dec 2026");
    expect(rangeLabel("2026-11-28", "2026-12-04")).toBe("28 Nov – 4 Dec 2026");
    expect(rangeLabel("2025-12-30", "2026-01-02")).toBe("30 Dec 2025 – 2 Jan 2026");
    expect(rangeLabel("2026-12-08", "2026-12-08")).toBe("8 Dec 2026");
  });
});

describe("failures page summary", () => {
  const row = (code: string, count: number | null, suppressed = false) => ({ code, who: "applicant", what: `The ${code} stopped it.`, todo: "Fix", status: 422, count, sessions: count, last_at: null, suppressed }) as never;

  it("leads with how many did not finish and the most common stop", () => {
    const s = failureSummary({ sessions: { total: 21, decided: 4, unfinished: 17 }, refusals: [row("a", 2), row("b", 11), row("c", null, true)], min_group: 3 });
    expect(s.tone).toBe("warn");
    expect(s.title).toBe("17 of 21 sessions did not finish. The most common stop: the b stopped it.");
    expect(topRefusal([row("a", 2), row("b", 11)])?.code).toBe("b");
  });

  it("says withheld, none, or all finished in words", () => {
    expect(failureSummary({ sessions: { total: null, decided: null, unfinished: null }, refusals: [], min_group: 3 }).title).toMatch(/Fewer than 3/);
    expect(failureSummary({ sessions: { total: 0, decided: 0, unfinished: 0 }, refusals: [], min_group: 3 }).title).toMatch(/No sessions/);
    expect(failureSummary({ sessions: { total: 5, decided: 5, unfinished: 0 }, refusals: [], min_group: 3 }).tone).toBe("ok");
  });

  it("gives each step its share of the unfinished sessions and none to a withheld step", () => {
    const stages = [{ status: "a", label: "A", count: 9 }, { status: "b", label: "B", count: 8 }, { status: "c", label: "C", count: null, suppressed: true }];
    expect(stageShares(stages, 17)).toEqual([53, 47, null]);
    expect(stageShares(stages, null)).toEqual([53, 47, null]);
  });
});

describe("the sessions-per-day chart", () => {
  const day = (d: string, started: number) => ({ day: d, started, verified: 0, not_verified: 0, unfinished: started });

  it("draws every day of the window: a day the API left out had no sessions and is zero, a withheld day stays withheld", () => {
    const withheld = { day: "2026-12-06", started: null, verified: null, not_verified: null, unfinished: null, suppressed: true };
    const days = fillDays([day("2026-12-07", 14), day("2026-12-04", 7), withheld], { from: "2026-12-01", to: "2026-12-07" });
    expect(days.map((d) => d.day)).toEqual(["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05", "2026-12-06", "2026-12-07"]);
    expect(days.map((d) => d.started)).toEqual([0, 0, 0, 7, 0, null, 14]);
    expect(days[5]!.suppressed).toBe(true);
  });

  it("with no window fills only between the first and last day sent, and never loses a day sent outside the window", () => {
    expect(fillDays([day("2026-12-07", 1), day("2026-12-05", 2)]).map((d) => d.day)).toEqual(["2026-12-05", "2026-12-06", "2026-12-07"]);
    expect(fillDays([day("2026-12-09", 1)], { from: "2026-12-07", to: "2026-12-08" }).map((d) => d.day)).toEqual(["2026-12-07", "2026-12-08", "2026-12-09"]);
    expect(fillDays([])).toEqual([]);
  });

  it("puts each label level with its point and moves close ones apart so none overlap, inside the chart", () => {
    const opts = { height: 22, top: 0, bottom: 200 };
    expect(placeLabels([100], opts)).toEqual([89]);
    const [a, b] = placeLabels([150, 155], opts);
    expect(Math.abs(a! - b!)).toBeGreaterThanOrEqual(22);
    expect(a!).toBeLessThan(b!); // the higher point keeps the higher label
    const low = placeLabels([199, 199, 199], opts);
    for (const t of low) expect(t + 22).toBeLessThanOrEqual(200);
    expect(new Set(low).size).toBe(3);
    expect(placeLabels([2], opts)).toEqual([0]);
  });
});

describe("the timezone list", () => {
  it("always offers UTC first and keeps the zone already in use", () => {
    const o = timezoneOptions("Asia/Calcutta");
    expect(o[0]?.id).toBe("UTC");
    expect(o.some((z) => z.id === "Asia/Calcutta")).toBe(true);
    expect(timezoneOptions("Mars/Olympus").some((z) => z.id === "Mars/Olympus")).toBe(true);
    expect(new Set(o.map((z) => z.id)).size).toBe(o.length);
  });
});

describe("scheduleProblem", () => {
  const id = "01a2a107-d365-75f3-a292-693c471e5c33";
  const ok = { purpose: "Weekly check", recipients: id, until: "2027-03-01" };
  it("says what is missing, in order", () => {
    expect(scheduleProblem({ ...ok, purpose: "" }, "2026-12-23")).toMatch(/why the report/);
    expect(scheduleProblem({ ...ok, recipients: "" }, "2026-12-23")).toMatch(/at least one recipient/);
    expect(scheduleProblem({ ...ok, recipients: "abc" }, "2026-12-23")).toMatch(/36 characters/);
    expect(scheduleProblem({ ...ok, until: "" }, "2026-12-23")).toMatch(/Choose the date/);
  });
  it("refuses an end date in the past, today, or more than a year away; accepts one in between", () => {
    expect(scheduleProblem({ ...ok, until: "2026-12-02" }, "2026-12-23")).toMatch(/after today/);
    expect(scheduleProblem({ ...ok, until: "2026-12-23" }, "2026-12-23")).toMatch(/after today/);
    expect(scheduleProblem({ ...ok, until: "2027-12-24" }, "2026-12-23")).toMatch(/at most a year/);
    expect(scheduleProblem({ ...ok, until: "2027-12-23" }, "2026-12-23")).toBeNull();
    expect(scheduleProblem(ok, "2026-12-23")).toBeNull();
  });
});
