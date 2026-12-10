import { describe, expect, it } from "vitest";

import { attention, isWaiting, percent, recentSummary, successRate } from "./overview-logic";

describe("success rate", () => {
  it("is the share of decided verifications that ended verified", () => {
    expect(successRate({ verified: 3, not_verified: 1, inconclusive: 0 })).toBe(0.75);
    expect(percent(0.75)).toBe("75%");
  });
  it("is empty, not zero, when nothing has ended", () => {
    expect(successRate({ verified: 0, not_verified: 0, inconclusive: 0 })).toBeNull();
    expect(percent(null)).toBe("-");
  });
});

describe("what is waiting", () => {
  it("counts a verification nobody has finished, and no finished one", () => {
    expect(isWaiting("ready")).toBe(true);
    expect(isWaiting("capture_started")).toBe(true);
    expect(isWaiting("completed")).toBe(false);
    expect(isWaiting("inconclusive")).toBe(false);
  });
});

describe("what needs attention", () => {
  const base = { productionOpen: true, activeWebhooks: 1, waiting: 0, inconclusive: 0, verified: 2 };
  it("says everything works when nothing is wrong", () => {
    expect(attention(base).map((n) => n.tone)).toEqual(["ok"]);
  });
  it("warns when no webhook is active and points to where to fix it", () => {
    const n = attention({ ...base, activeWebhooks: 0 });
    expect(n[0]?.tone).toBe("warn");
    expect(n[0]?.go?.tab).toBe("endpoints");
  });
  it("says production is closed, and says nothing is fine when it is", () => {
    expect(attention({ ...base, productionOpen: false })[0]?.go?.tab).toBe("verify-api");
    expect(attention(base).some((n) => n.tone === "ok")).toBe(true);
  });
  it("splits each note into a title and a short explanation", () => {
    const n = attention({ ...base, waiting: 5 }).find((x) => x.go?.label === "See them");
    expect(n?.title).toBe("5 verifications are waiting for a person to finish them.");
    expect(n?.detail).toMatch(/photographs/);
  });
  it("counts the verifications that ended without an answer", () => {
    expect(attention({ ...base, inconclusive: 2 }).some((n) => n.title.startsWith("2 verifications ended without an answer") && n.detail === "Open them to see why.")).toBe(true);
  });
});

describe("the recent verifications sentence", () => {
  const s = (status: string) => ({ status });
  it("counts finished, without an answer and still with the customer", () => {
    const r = recentSummary([s("completed"), s("completed"), s("inconclusive"), ...Array.from({ length: 5 }, () => s("capture_started"))]);
    expect(r.title).toBe("Showing 8 recent verifications: 2 finished, 1 without an answer and 5 still with the customer.");
    expect([r.finished, r.noAnswer, r.waiting, r.other]).toEqual([2, 1, 5, 0]);
  });
  it("counts anything else as ended another way, so the numbers add up", () => {
    const r = recentSummary([s("completed"), s("expired"), s("canceled")]);
    expect(r.title).toBe("Showing 3 recent verifications: 1 finished and 2 ended another way.");
  });
  it("says there are none yet", () => {
    expect(recentSummary([]).title).toBe("No verifications yet.");
    expect(recentSummary([s("completed")]).title).toBe("Showing 1 recent verification: 1 finished.");
  });
});
