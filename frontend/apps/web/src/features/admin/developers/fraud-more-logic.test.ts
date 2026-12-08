import { describe, expect, it } from "vitest";

import { blockButtons, buildQueryParams, expiryFromDays, layoutGraph, parseTargets, queryButtons, shareText } from "./fraud-more-logic";

describe("fraud console rules", () => {
  it("never offers the maker the second-person step", () => {
    expect(queryButtons({ status: "IN_REVIEW", maker: "a", replay_current: true }, "a").approve).toBe(false);
    expect(queryButtons({ status: "IN_REVIEW", maker: "a", replay_current: true }, "b").approve).toBe(true);
    expect(blockButtons({ status: "PROPOSED", maker: "a" }, "a").approve).toBe(false);
    expect(blockButtons({ status: "CHALLENGED", maker: "a" }, "b").resolve).toBe(true);
  });
  it("needs a replay on the current version before a draft is submitted", () => {
    expect(queryButtons({ status: "DRAFT", maker: "a", replay_current: false }, "a").submit).toBe(false);
    expect(queryButtons({ status: "DRAFT", maker: "a", replay_current: true }, "a").submit).toBe(true);
  });
  it("refuses a weak-only query before sending", () => {
    const f = { types: ["ADDRESS"], minStrength: "", minSessions: "", windowDays: "", risk: "", both: false };
    expect(buildQueryParams(f).problem).toMatch(/weak/);
    expect(buildQueryParams({ ...f, types: ["EXACT_REFERENCE", "ADDRESS"], both: true }).problem).toBeNull();
    expect(buildQueryParams({ ...f, types: ["EXACT_REFERENCE"], minSessions: "0" }).problem).toMatch(/whole number/);
  });
  it("parses targets", () => {
    expect(parseTargets("a, b\nb").ids).toEqual(["a", "b"]);
    expect(parseTargets("  ").problem).not.toBeNull();
    expect(parseTargets(Array.from({ length: 61 }, (_, i) => `s${i}`).join(",")).problem).not.toBeNull();
  });
  it("sets an end time", () => {
    expect(expiryFromDays(2, new Date("2026-01-01T00:00:00Z"))).toBe("2026-01-03T00:00:00.000Z");
  });
  it("lays the seed in the middle and dashes weak links", () => {
    const g = layoutGraph({
      nodes: [{ id: "s", type: "session", outcome: "x", country: null, is_seed: true }, { id: "t", type: "session", outcome: "x", country: null, is_seed: false }],
      edges: [{ edge_id: "e", type: "ADDRESS", nodes: ["s", "t"], strength: "WEAK", weak_only: true } as never],
    }, 100);
    expect(g.nodes.find((n) => n.seed)).toMatchObject({ x: 50, y: 50 });
    expect(g.lines[0]?.weak).toBe(true);
  });
  it("keeps hidden shares as words", () => {
    expect(shareText("not shown")).toBe("not shown");
    expect(shareText(0.5)).toBe("50%");
    expect(shareText(null)).toBe("not available");
  });
});
