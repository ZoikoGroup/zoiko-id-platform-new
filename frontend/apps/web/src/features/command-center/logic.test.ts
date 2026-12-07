import { describe, expect, it } from "vitest";

import { ago, basis, countText, defaultWindow, failureHeadline, label, shown, splitRefusals, viewOf, VIEWS } from "./logic";

describe("Command Center figures (WF-02 truthfulness rules)", () => {
  it("has the thirteen governed views and falls back to the overview", () => {
    expect(VIEWS).toHaveLength(13);
    expect(viewOf("economics")).toBe("economics");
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
