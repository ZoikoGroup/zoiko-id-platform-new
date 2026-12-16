import { describe, expect, it } from "vitest";

import { actionsFor, approvalCounts, approvalsRequired, codeText, flagsToAcknowledge, shortDigest, sourceStatus, summarize } from "./source-logic";

const approval = (approver: string, kind: "PUBLISH" | "ROLLBACK") => ({ approver, at: "2026-11-18T12:00:00Z", acknowledged: [], kind });

describe("sanctions source release", () => {
  it("says every validation code in words and an unknown code as itself", () => {
    for (const c of ["LEGACY_SOURCE_REJECTED", "HOST_NOT_THE_PUBLISHERS", "SCHEMA_INVALID", "ZERO_ROWS", "COUNT_DRIFT_ABOVE_LIMIT", "TWO_APPROVERS_REQUIRED"]) {
      expect(codeText(c)).not.toBe(c);
    }
    expect(codeText("SOMETHING_NEW")).toBe("SOMETHING_NEW");
    expect(codeText("FLAG_NOT_ACKNOWLEDGED:ZERO_ROWS")).toContain("The file holds no entries");
    expect(codeText("STATE_QUARANTINED")).toContain("quarantined");
  });

  it("counts publish and rollback approvals separately, by distinct person", () => {
    const r = { approvals: [approval("a", "PUBLISH"), approval("a", "PUBLISH"), approval("b", "PUBLISH"), approval("c", "ROLLBACK")] };
    expect(approvalCounts(r)).toEqual({ publish: 2, rollback: 1 });
    expect(approvalCounts({ approvals: [] })).toEqual({ publish: 0, rollback: 0 });
  });

  it("offers only what the state allows", () => {
    expect(actionsFor({ state: "VALIDATED", publishable: [] })).toEqual({ approve: true, publish: true, rollback: false });
    expect(actionsFor({ state: "VALIDATED", publishable: ["TWO_APPROVERS_REQUIRED"] })).toEqual({ approve: true, publish: false, rollback: false });
    expect(actionsFor({ state: "QUARANTINED", publishable: [] })).toEqual({ approve: false, publish: false, rollback: false });
    expect(actionsFor({ state: "ACTIVE", publishable: [] })).toEqual({ approve: false, publish: false, rollback: false });
    expect(actionsFor({ state: "SUPERSEDED", publishable: [] })).toEqual({ approve: false, publish: false, rollback: true });
  });

  it("lists the flags to acknowledge and shortens a digest", () => {
    expect(flagsToAcknowledge({ flags: ["ZERO_ROWS", "COUNT_DRIFT_ABOVE_LIMIT"] })).toEqual(["ZERO_ROWS", "COUNT_DRIFT_ABOVE_LIMIT"]);
    expect(shortDigest("a".repeat(64))).toBe("aaaaaaaaaaaa…");
    expect(shortDigest("abc")).toBe("abc");
  });
});

describe("sanctions source status", () => {
  const base = { freshness: "NEVER_RELEASED" as const, address_on_record: true, unavailable_reason: null, latest_release: null, awaiting_approval: 0, max_age_hours: 48 };

  it("never says fresh unless the platform reported it fresh", () => {
    expect(sourceStatus(base).label).toBe("Not yet released");
    expect(sourceStatus({ ...base, freshness: "FRESH" }).tone).toBe("ok");
    expect(sourceStatus({ ...base, freshness: "STALE" })).toMatchObject({ tone: "danger", label: "Stale" });
  });

  it("gives the reason when nothing can be fetched", () => {
    const s = sourceStatus({ ...base, address_on_record: false, unavailable_reason: "Needs an account token." });
    expect(s).toMatchObject({ tone: "warn", label: "Cannot be fetched", reason: "Needs an account token." });
  });

  it("shows a quarantined newest file with its reason even when an older release is in use", () => {
    const latest = { release_id: "r", state: "QUARANTINED" as const, fetched_at: "2026-12-16T10:00:00Z", blocked: ["HOST_NOT_THE_PUBLISHERS"], flags: [] };
    const s = sourceStatus({ ...base, freshness: "FRESH", latest_release: latest });
    expect(s.tone).toBe("danger");
    expect(s.reason).toContain("not one the publisher is recorded as using");
  });

  it("says a newer file is waiting without hiding the corpus in use", () => {
    expect(sourceStatus({ ...base, freshness: "FRESH", awaiting_approval: 1 }).label).toBe("Fresh, newer file waiting");
    expect(sourceStatus({ ...base, awaiting_approval: 1 }).label).toBe("Staged, awaiting approval");
  });

  it("needs one approval from a single operator and two otherwise", () => {
    expect(approvalsRequired(true)).toBe(1);
    expect(approvalsRequired(false)).toBe(2);
  });

  it("counts the summary from the sources as reported", () => {
    const item = (freshness: "FRESH" | "STALE" | "NEVER_RELEASED", over: object = {}) => ({ freshness, address_on_record: true, awaiting_approval: 0, quarantined: 0, active_release: null, ...over });
    const t = summarize([item("FRESH", { active_release: {} }), item("NEVER_RELEASED", { address_on_record: false }), item("STALE", { awaiting_approval: 2, quarantined: 1 })] as never);
    expect(t).toEqual({ total: 3, inUse: 1, fresh: 1, stale: 1, notReleased: 1, noAddress: 1, awaiting: 2, quarantined: 1 });
  });
});
