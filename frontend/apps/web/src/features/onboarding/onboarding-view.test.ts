import { describe, expect, it } from "vitest";

import { connectorCounts, plural, statusChip, summarize, type StepState } from "./onboarding-view";

describe("statusChip", () => {
  it("done is Completed, whatever else is true", () => {
    expect(statusChip("done", true)).toEqual({ label: "Completed", tone: "ok" });
  });
  it("a step that needs the person's action is Action required", () => {
    expect(statusChip("current", true)).toEqual({ label: "Action required", tone: "danger" });
    expect(statusChip("todo", true).label).toBe("Action required");
  });
  it("otherwise follows the state", () => {
    expect(statusChip("current", false).label).toBe("In progress");
    expect(statusChip("optional", false).label).toBe("Optional");
    expect(statusChip("todo", false).label).toBe("Not started");
  });
});

describe("summarize", () => {
  const s = (...x: StepState[]) => summarize(x);

  it("counts done over the steps that count, and leaves out an optional step that was not done", () => {
    const p = s("done", "done", "optional", "current", "todo");
    expect(p).toMatchObject({ total: 4, done: 2, inProgress: 1, percent: 50 });
  });
  it("an optional step that was done counts as done", () => {
    // the caller turns a done optional step into "done", so it is in both the total and the done count
    expect(s("done", "done", "done").percent).toBe(100);
  });
  it("every required step done is 100 percent even when an optional one is left", () => {
    expect(s("done", "optional", "done")).toMatchObject({ total: 2, done: 2, percent: 100 });
  });
  it("puts the focus on the first step in progress, else the first not started, else the last", () => {
    expect(s("done", "todo", "current", "todo").focus).toBe(2);
    expect(s("done", "todo", "todo").focus).toBe(1);
    expect(s("done", "done", "optional").focus).toBe(2);
  });
  it("is 0 percent with nothing to count", () => {
    expect(s("optional", "optional").percent).toBe(0);
    expect(s().total).toBe(0);
  });
});

describe("connectorCounts", () => {
  const c = (connector_type: string, health = "HEALTHY") => ({ connector_type, health }) as never;
  it("separates identity providers from directory and HR sources", () => {
    expect(connectorCounts([c("OIDC_IDP"), c("SAML_IDP"), c("SCIM"), c("HRIS"), c("WEBHOOK")])).toEqual({ idps: 2, sources: 2 });
  });
  it("a quarantined connector is not in use", () => {
    expect(connectorCounts([c("OIDC_IDP", "QUARANTINED"), c("SCIM", "DEGRADED")])).toEqual({ idps: 0, sources: 1 });
  });
  it("nothing loaded is nothing connected", () => {
    expect(connectorCounts(undefined)).toEqual({ idps: 0, sources: 0 });
  });
});

describe("plural", () => {
  it("reads naturally", () => {
    expect(plural(1, "domain")).toBe("1 domain");
    expect(plural(0, "domain")).toBe("0 domains");
    expect(plural(2, "identity provider")).toBe("2 identity providers");
  });
});
