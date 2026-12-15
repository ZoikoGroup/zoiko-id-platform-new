import { describe, expect, it } from "vitest";

import { checklistHeadline, describeScopeChanges, errorGuidance, formatDuration, nextStepTargetTab, quickstartProgress, requestResultBadge, requestTypeLabel, scopeChangeState, scopeList, scopeWords, sdkAction, sdkProblem, sdkStateWords, suiteHeadline, verdictWords, waitingForApproval } from "./developer-logic";

describe("the first-verification checklist", () => {
  it("is ready only when the partner confirmed a signed webhook", () => {
    expect(checklistHeadline({ ready: true, next_step: null, next_action: null }).tone).toBe("ok");
    const open = checklistHeadline({ ready: false, next_step: "ENDPOINT", next_action: "Register an HTTPS endpoint." });
    expect(open).toEqual({ tone: "info", text: "Register an HTTPS endpoint." });
  });
  it("shows no time for an unfinished install and plain words for a finished one", () => {
    expect(formatDuration(null)).toBe("Not finished yet");
    expect(formatDuration(45)).toBe("45 seconds");
    expect(formatDuration(60)).toBe("1 minute");
    expect(formatDuration(540)).toBe("9 minutes");
    expect(formatDuration(3900)).toBe("1 hour 5 min");
  });
});

describe("the SDK register", () => {
  it("offers only the button a package has earned and explains every problem", () => {
    expect(sdkAction({ action: "VIEW_SOURCE" })).toBe("View the source");
    expect(sdkAction({ action: "DOWNLOAD" })).toBe("Download");
    expect(sdkStateWords({ state: "EXPERIMENTAL", published: false })).toContain("not for production use");
    expect(sdkStateWords({ state: "BETA", published: false })).toBe("Beta (not yet published)");
    expect(sdkProblem("GA_TEST_RUN_IS_STALE")).toContain("90 days");
    expect(sdkProblem("SOMETHING_NEW")).toBe("SOMETHING_NEW");
  });
});

describe("error guidance", () => {
  it("says when it is safe to retry and when the platform does not raise an error yet", () => {
    expect(errorGuidance({ caller_behavior: "Wait.", retryable: true, raised_today: true })).toBe("Wait. (safe to retry after waiting)");
    expect(errorGuidance({ caller_behavior: "Stop.", retryable: false, raised_today: true })).toBe("Stop.");
    expect(errorGuidance({ caller_behavior: "Stop.", retryable: false, raised_today: false })).toContain("does not raise this one yet");
  });
});

describe("scope changes", () => {
  const base = { needs_approval: true, approved_by: [] as string[], pending: false, proposed_by: "a" };
  it("is not in force until someone else approves it, and the proposer cannot", () => {
    expect(scopeChangeState(base, "a")).toEqual({ state: "Waiting for a second person. It is not in force yet.", canApprove: false });
    expect(scopeChangeState(base, "b").canApprove).toBe(true);
    expect(scopeChangeState({ ...base, approved_by: ["a"] }, "b").canApprove).toBe(true); // a self-approval row does not count
    expect(scopeChangeState({ ...base, approved_by: ["b"] }, "c")).toEqual({ state: "In force. A second person approved it.", canApprove: false });
    expect(scopeChangeState({ ...base, needs_approval: false }, "b").state).toBe("In force.");
    expect(scopeChangeState({ ...base, approved_by: ["a"] }, "a", true)).toEqual({ state: "In force. It was approved.", canApprove: false }); // one approver is enough when the deployment says so
    expect(scopeChangeState(base, "a", true).canApprove).toBe(true);
    expect(scopeChangeState({ ...base, pending: true }, "b").state).toContain("staged");
  });
  it("describes scopes in words and falls back to the id", () => {
    expect(scopeWords("verifications:create")).toBe("Start verification sessions");
    expect(scopeWords("future:scope")).toBe("future:scope");
  });
});

describe("health and the test run", () => {
  it("never calls an untried endpoint healthy and never calls a pass a certification", () => {
    expect(verdictWords("UNKNOWN")).toBe("Nothing delivered yet");
    expect(verdictWords("FAILING")).toBe("Failing");
    expect(suiteHeadline({ status: "NOT_RUN" })).toBe("No scored test run yet.");
    expect(suiteHeadline({ status: "PASSED", personas_passed: 11, personas_total: 11 })).toContain("not a certification");
    expect(suiteHeadline({ status: "NOT_CURRENT" })).toContain("more than 90 days");
  });
});

describe("scope changes in words", () => {
  const mk = (version: number, scopes: string[], over: Record<string, unknown> = {}) => ({
    change_id: `c${version}`, version, kind: "ADD" as const, scopes, needs_approval: true, proposed_by: "a", approved_by: [] as string[],
    effective_at: "2026-12-07T00:00:00Z", pending: false, reason: "why", ...over,
  });
  it("says what a change adds or removes against the version before it", () => {
    const rows = describeScopeChanges([mk(2, ["x", "y"]), mk(1, ["x"], { needs_approval: false })]);
    expect(rows[0]?.added).toEqual(["y"]);
    expect(rows[0]?.removed).toEqual([]);
    expect(rows[1]?.added).toBeNull(); // nothing earlier to compare with
  });
  it("lists only the changes still waiting for a second person", () => {
    const rows = describeScopeChanges([mk(3, ["x", "y"]), mk(2, ["x", "y"], { approved_by: ["b"] }), mk(1, ["x"], { needs_approval: false })]);
    expect(waitingForApproval(rows).map((r) => r.change.version)).toEqual([3]);
    expect(rows[1]?.stateText).toBe("In force");
  });
  it("calls a future change staged", () => {
    expect(describeScopeChanges([mk(2, ["x"], { pending: true, needs_approval: false })])[0]?.state).toBe("STAGED");
  });
  it("writes a list of scopes in plain words", () => {
    expect(scopeList(["usage:read", "future:scope"])).toBe("Read usage, future:scope");
  });
});

describe("overview matrix and progress helpers", () => {
  it("maps routes to concise request type labels and HTTP status pills", () => {
    expect(requestTypeLabel("/v1/verify/sessions", "POST")).toBe("Session");
    expect(requestTypeLabel("/oauth2/token", "POST")).toBe("Auth");
    expect(requestTypeLabel("/v1/webhooks/endpoints", "POST")).toBe("Webhook");
    expect(requestResultBadge(202, null)).toEqual({ tone: "info", label: "202 pending" });
    expect(requestResultBadge(200, null)).toEqual({ tone: "ok", label: "200 ok" });
    expect(requestResultBadge(401, "UNAUTHORIZED")).toEqual({ tone: "warn", label: "401 denied" });
    expect(requestResultBadge(502, null)).toEqual({ tone: "danger", label: "502 failed" });
  });

  it("computes quickstart completion percentage and maps step indices to tabs", () => {
    expect(quickstartProgress([{ done: true }, { done: true }, { done: false }, { done: false }, { done: false }])).toEqual({
      completed: 2,
      total: 5,
      pct: 40,
    });
    expect(quickstartProgress([])).toEqual({ completed: 0, total: 0, pct: 0 });
    expect(nextStepTargetTab(0)).toBe("api-sdks");
    expect(nextStepTargetTab(2)).toBe("sandbox");
    expect(nextStepTargetTab(4)).toBe("readiness");
  });
});
