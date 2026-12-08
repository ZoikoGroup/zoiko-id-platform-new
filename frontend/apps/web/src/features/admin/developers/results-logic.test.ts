import type { VerifyApiDecision } from "@zoiko/api-client";
import { describe, expect, it } from "vitest";

import { checkLabel, cleanReference, historyLines, faceGauge, outcomeLabel, photoOutcome, riskLevel, strengthOf, STATUS_FILTERS } from "./results-logic";

const d = (n: number, outcome: VerifyApiDecision["outcome"], sup: string | null): VerifyApiDecision => ({
  decision_id: `dec_${n}`,
  decision_version: n,
  supersedes_decision_id: sup,
  outcome,
  checks: [],
  reason_codes: [],
  policy_version: "p",
  completed_at: "2026-11-24T10:00:00Z",
  sandbox: true,
  assurance: null,
});

describe("results card", () => {
  it("shows the newest decision first and says what it replaced", () => {
    const lines = historyLines([d(1, "review_required", null), d(2, "verified", "dec_1")]);
    expect(lines.map((l) => l.id)).toEqual(["dec_2", "dec_1"]);
    expect(lines[0]).toMatchObject({ current: true });
    expect(lines[0]!.text).toBe("Version 2: Verified (replaced version 1)");
    expect(lines[1]!.current).toBe(false);
  });
  it("names outcomes and checks, with a fallback that never hides an unknown one", () => {
    expect(outcomeLabel("not_verified").label).toBe("Not verified");
    expect(outcomeLabel("something")).toEqual({ label: "something", tone: "neutral" });
    expect(checkLabel("face_match")).toBe("Face match");
    expect(checkLabel("new_check")).toBe("new check");
  });
  it("matches a reference exactly as typed and ignores a blank one", () => {
    expect(cleanReference("  cust-1 ")).toBe("cust-1");
    expect(cleanReference("   ")).toBeUndefined();
  });
  it("offers the states a session can be searched by", () => {
    expect(STATUS_FILTERS[0]).toEqual({ id: "", label: "Any state" });
    expect(STATUS_FILTERS.map((s) => s.id)).toContain("manual_review");
  });
});

describe("the face similarity shown to the company's administrators", async () => {
  const { scoreLine } = await import("./results-logic");
  it("says how far above or below the line the face was, and nothing when none was measured", () => {
    expect(scoreLine({ score: "0.620", threshold: "0.363" })).toBe("Similarity 0.62 (needed 0.36): above the line");
    expect(scoreLine({ score: "0.300", threshold: "0.363" })).toContain("below the line");
    expect(scoreLine({ score: "0.500" })).toBe("Similarity 0.50");
    expect(scoreLine({})).toBeNull();
    expect(scoreLine({ score: "x" })).toBeNull();
  });
});

describe("a kept photograph that was refused", () => {
  it("says what was wrong, and says nothing for one that reached a decision", () => {
    expect(photoOutcome({ result: "SUBMITTED", reason_code: null })).toEqual({ refused: false, text: "" });
    expect(photoOutcome({})).toEqual({ refused: false, text: "" });
    expect(photoOutcome({ result: "REFUSED", reason_code: "DETAILS_DO_NOT_MATCH_DOCUMENT" }).text).toContain("not found on the document");
    expect(photoOutcome({ result: "REFUSED", reason_code: "DOCUMENT_NAME_NOT_READ" }).text).toContain("could not be read");
    expect(photoOutcome({ result: "REFUSED", reason_code: "SOMETHING_NEW" })).toEqual({ refused: true, text: "Refused before a decision was made." });
  });
});

describe("risk summary words", () => {
  it("names each level and falls back to the raw level", () => {
    expect(riskLevel("HIGH")).toEqual({ label: "High risk", tone: "danger" });
    expect(riskLevel("NOT_ENOUGH_SIGNALS").tone).toBe("neutral");
    expect(riskLevel("NEW").label).toBe("NEW");
  });
});

describe("risk graph helpers", () => {
  it("places the face score against the line and says how far", () => {
    expect(faceGauge("0.520", "0.363")).toEqual({ score: 0.52, line: 0.363, passed: true, gap: 0.157 });
    expect(faceGauge("0.330", "0.363")).toMatchObject({ passed: false, gap: 0.033 });
    expect(faceGauge(undefined, "0.363")).toBeNull();
    expect(faceGauge("x", "0.363")).toBeNull();
  });
  it("names how strongly a signal counts and treats a missing weight as minor", () => {
    expect(strengthOf(3).label).toBe("Strong");
    expect(strengthOf(undefined).label).toBe("Minor");
    expect(strengthOf(9).label).toBe("Minor");
  });
});
