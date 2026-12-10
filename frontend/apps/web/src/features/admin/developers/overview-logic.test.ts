import { describe, expect, it } from "vitest";

import { attention, isWaiting, monthSummary, percent, stillOpen, successRate } from "./overview-logic";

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
  it("counts the verifications that ended without an answer", () => {
    expect(attention({ ...base, inconclusive: 2 }).some((n) => n.text.startsWith("2 verifications ended without an answer"))).toBe(true);
  });
});

describe("month summary", () => {
  const c = { sessions_started: 21, verified: 3, not_verified: 0, inconclusive: 1, review_required: 0, canceled: 0, expired: 0 };
  it("counts what is still open and never goes below zero", () => {
    expect(stillOpen(c)).toBe(17);
    expect(stillOpen({ ...c, sessions_started: 2 })).toBe(0);
  });
  it("says how many started, the success rate and what is left", () => {
    const s = monthSummary(c, 1);
    expect(s.title).toBe("21 verifications started this month: 75% of those that ended were verified.");
    expect(s.detail).toBe("3 verified, 1 ended without an answer and 17 are still open. Your first verification has 1 step left.");
  });
  it("says so plainly when nothing has started or ended", () => {
    expect(monthSummary({ ...c, sessions_started: 0, verified: 0, inconclusive: 0 }, null)).toEqual({ title: "No live verifications have started this month yet.", detail: "" });
    expect(monthSummary({ ...c, sessions_started: 2, verified: 0, inconclusive: 0 }, 0).title).toBe("2 verifications started this month: none has ended yet.");
  });
});
