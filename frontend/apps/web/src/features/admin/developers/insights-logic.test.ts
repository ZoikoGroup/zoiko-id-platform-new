import type { VerifyApiInsights } from "@zoiko/api-client";
import { describe, expect, it } from "vitest";

import { biggestDrop, challengeText, dropText, funnelRows, medianText, reasonText, stageSub } from "./insights-logic";

const base: VerifyApiInsights = {
  days: 30,
  environment: "production",
  stages: [
    { stage: "created", label: "Link made", count: 100 },
    { stage: "opened", label: "Opened by the customer", count: 80 },
    { stage: "started", label: "Started the photographs", count: 50 },
    { stage: "decided", label: "Reached an answer", count: 45 },
  ],
  ended: { verified: 40, not_verified: 1, inconclusive: 4, review_required: 0, expired: 20, canceled: 0, still_open: 5 },
  reasons: [],
  challenge: { passed: 0, not_confirmed: 0 },
  median_seconds: 75,
  share_reaching_answer: 0.45,
  note: "",
};

describe("the identity verification insights", () => {
  it("shows each step as a share of the one before and of the first", () => {
    const rows = funnelRows(base);
    expect(rows[0]).toMatchObject({ count: 100, ofPrevious: null, ofFirst: 1 });
    expect(rows[1]).toMatchObject({ ofPrevious: 0.8, ofFirst: 0.8 });
    expect(rows[2]!.ofPrevious).toBeCloseTo(0.625);
  });

  it("names the step where most people stop, and nothing when nobody does", () => {
    expect(biggestDrop(base)).toEqual({ from: "Opened by the customer", to: "Started the photographs", lost: 30 });
    expect(biggestDrop({ ...base, stages: base.stages.map((s) => ({ ...s, count: 10 })) })).toBeNull();
  });

  it("does not divide by zero when nothing was created", () => {
    const empty = { ...base, stages: base.stages.map((s) => ({ ...s, count: 0 })) };
    expect(funnelRows(empty).every((r) => r.ofFirst === null && (r.ofPrevious === null))).toBe(true);
    expect(biggestDrop(empty)).toBeNull();
  });

  it("puts times and reasons in plain words and never hides an unknown code", () => {
    expect(medianText(null)).toBe("-");
    expect(medianText(75)).toBe("75 seconds");
    expect(medianText(300)).toBe("5 minutes");
    expect(reasonText("LIVENESS_NOT_CONFIRMED")).toMatch(/head-turn/);
    expect(reasonText("SOMETHING_NEW")).toBe("SOMETHING_NEW");
  });

  it("speaks of the head-turn check only when it was used", () => {
    expect(challengeText({ passed: 0, not_confirmed: 0 })).toBeNull();
    expect(challengeText({ passed: 9, not_confirmed: 1 })).toContain("9 of 10");
  });
});

describe("funnel wording", () => {
  it("says what each percentage is a share of", () => {
    expect(stageSub("created")).toBe("Starting point");
    expect(stageSub("started")).toBe("of those who opened");
    expect(stageSub("mystery")).toBe("of the step before");
  });
  it("says what was lost between steps, or that no one left", () => {
    expect(dropText("opened", 9)).toBe("9 did not open the link");
    expect(dropText("decided", 8)).toBe("8 left before an answer");
    expect(dropText("started", 0)).toBe("No one left here");
    expect(dropText("mystery", 2)).toBe("2 did not continue");
  });
});
